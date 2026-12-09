import crypto from 'node:crypto';
import express from 'express';
import bcrypt from 'bcrypt';
import mongoose from 'mongoose';
import { z } from 'zod';
import {
  BANK_TYPES,
  BLOOD_GROUPS,
  COMPONENTS,
  DEFAULT_PAR_LEVELS,
} from '../config/constants.ts';
import { AuditLog } from '../models/AuditLog.ts';
import { Bank } from '../models/Bank.ts';
import { BloodRequest } from '../models/BloodRequest.ts';
import { InventoryBatch } from '../models/InventoryBatch.ts';
import { ParLevel } from '../models/ParLevel.ts';
import { getOrCreateSettings } from '../models/Settings.ts';
import { Transfer } from '../models/Transfer.ts';
import { User } from '../models/User.ts';
import { requireAuth, requireRole } from '../middleware/auth.ts';
import { AppError, parseWithZod } from '../middleware/errorHandler.ts';
import { recordAudit } from '../services/auditService.ts';
import { emitToAllBanks } from '../socket.ts';

const router = express.Router();

// Strictly enforce role = 'admin' on ALL /api/admin/* endpoints
router.use(requireAuth, requireRole('admin'));

const createBankSchema = z.object({
  name: z.string().min(3).max(160).trim(),
  type: z.enum(BANK_TYPES),
  city: z.string().min(2).max(80).trim(),
  district: z.string().min(2).max(80).trim(),
  address: z.string().min(5).max(300).trim(),
  phone: z.string().min(6).max(30).trim(),
  lat: z.number().min(7).max(14.5), // Tamil Nadu latitude bounds
  lng: z.number().min(76).max(81), // Tamil Nadu longitude bounds
  officerName: z.string().min(2).max(80).trim(),
  email: z.string().email().trim().toLowerCase(),
  password: z.string().min(8).max(128),
});

const resetPasswordSchema = z.object({
  newPassword: z.string().min(8).max(128),
});

const toggleStatusSchema = z.object({
  isActive: z.boolean(),
});

const updateSettingsSchema = z
  .object({
    weights: z.object({
      expiry: z.number().min(0).max(1),
      deficit: z.number().min(0).max(1),
      compatibility: z.number().min(0).max(1),
      distance: z.number().min(0).max(1),
      quantity: z.number().min(0).max(1),
    }),
    expiryWindowsHours: z.object({
      Platelets: z.number().int().min(1).max(720),
      'Whole Blood': z.number().int().min(1).max(1000),
      'Red Blood Cells': z.number().int().min(1).max(1200),
      Plasma: z.number().int().min(1).max(8760),
    }),
    maxRadiusKm: z.number().min(10).max(1000),
    avgSpeedKmph: z.number().min(10).max(120),
    roadFactor: z.number().min(1).max(2.5),
    safetyBufferHours: z.number().min(0).max(48),
  })
  .refine(
    (data) => {
      const sum =
        data.weights.expiry +
        data.weights.deficit +
        data.weights.compatibility +
        data.weights.distance +
        data.weights.quantity;
      return Math.abs(sum - 1.0) < 0.001;
    },
    { message: 'Scoring weights must sum to exactly 1.0', path: ['weights'] },
  );

// 1. Network Overview (Map, KPIs, Activity Feed)
router.get('/overview', async (_req, res, next) => {
  try {
    const now = new Date();
    const [settings, banks, batches, pars, activeTransfersCount, completedSavedAgg, recentActivity] =
      await Promise.all([
        getOrCreateSettings(),
        Bank.find({}).sort({ name: 1 }).lean(),
        InventoryBatch.find({ expiryDate: { $gt: now } }).lean(),
        ParLevel.find({}).lean(),
        Transfer.countDocuments({ status: { $in: ['initiated', 'accepted', 'in_transit'] } }),
        Transfer.aggregate([
          { $match: { status: 'completed' } },
          { $group: { _id: null, totalUnits: { $sum: '$units' } } },
        ]),
        AuditLog.find({}).sort({ createdAt: -1 }).limit(18).lean(),
      ]);

    const parMap = new Map(pars.map((p) => [`${p.bank.toString()}|${p.bloodGroup}|${p.component}`, p.parUnits]));
    const stockByBank = new Map<string, number>();
    const expiringByBank = new Map<string, number>();
    const stockDetailByBank = new Map<string, number>();
    let totalExpiringUnitsInWindow = 0;

    for (const b of batches) {
      const bankId = b.bank.toString();
      const avail = Math.max(b.units - b.reservedUnits, 0);
      stockByBank.set(bankId, (stockByBank.get(bankId) || 0) + avail);

      const dKey = `${bankId}|${b.bloodGroup}|${b.component}`;
      stockDetailByBank.set(dKey, (stockDetailByBank.get(dKey) || 0) + avail);

      const hoursLeft = (new Date(b.expiryDate).getTime() - now.getTime()) / 3600000;
      const win = settings.expiryWindowsHours[b.component];
      if (avail > 0 && hoursLeft > 0 && hoursLeft <= win) {
        totalExpiringUnitsInWindow += avail;
        expiringByBank.set(bankId, (expiringByBank.get(bankId) || 0) + avail);
      }
    }

    const bankMarkers = banks.map((bank) => {
      const id = bank._id.toString();
      const totalUnits = stockByBank.get(id) || 0;
      const expiringUnits = expiringByBank.get(id) || 0;

      // Compute stock health based on total par coverage & deficits
      let totalPar = 0;
      let criticalDeficits = 0;
      for (const comp of COMPONENTS) {
        for (const bg of BLOOD_GROUPS) {
          const par = parMap.get(`${id}|${bg}|${comp}`) ?? DEFAULT_PAR_LEVELS[comp][bg];
          totalPar += par;
          const avail = stockDetailByBank.get(`${id}|${bg}|${comp}`) || 0;
          if (avail < par * 0.25) criticalDeficits++;
        }
      }

      const ratio = totalPar > 0 ? totalUnits / totalPar : 1;
      let stockHealth: 'healthy' | 'warning' | 'critical' = 'healthy';
      if (!bank.isActive || ratio < 0.45 || criticalDeficits >= 10) {
        stockHealth = 'critical';
      } else if (ratio < 0.7 || expiringUnits >= 12 || criticalDeficits >= 5) {
        stockHealth = 'warning';
      }

      return {
        _id: id,
        name: bank.name,
        type: bank.type,
        city: bank.city,
        district: bank.district,
        address: bank.address,
        phone: bank.phone,
        lat: bank.lat,
        lng: bank.lng,
        isActive: bank.isActive,
        totalUnits,
        expiringUnits,
        stockHealth,
      };
    });

    res.json({
      kpis: {
        connectedBanks: banks.filter((b) => b.isActive).length,
        totalBanks: banks.length,
        unitsExpiringInWindow: totalExpiringUnitsInWindow,
        activeTransfers: activeTransfersCount,
        unitsSaved: completedSavedAgg[0]?.totalUnits || 0,
      },
      banks: bankMarkers,
      recentActivity,
    });
  } catch (err) {
    next(err);
  }
});

// 2. Banks Management
router.get('/banks', async (_req, res, next) => {
  try {
    const [banks, users] = await Promise.all([
      Bank.find({}).sort({ city: 1, name: 1 }).lean(),
      User.find({ role: 'bank' }).select('-passwordHash').lean(),
    ]);

    const userByBank = new Map(users.map((u) => [u.bank?.toString(), u]));
    const result = banks.map((b) => {
      const u = userByBank.get(b._id.toString());
      return {
        ...b,
        _id: b._id.toString(),
        account: u
          ? {
              userId: u._id.toString(),
              name: u.name,
              email: u.email,
              isActive: u.isActive,
              lastLoginAt: u.lastLoginAt,
              isLocked: Boolean(u.lockUntil && new Date(u.lockUntil).getTime() > Date.now()),
            }
          : null,
      };
    });

    res.json({ banks: result });
  } catch (err) {
    next(err);
  }
});

router.post('/banks', async (req, res, next) => {
  try {
    const data = parseWithZod(createBankSchema, req.body);

    const existingEmail = await User.findOne({ email: data.email });
    if (existingEmail) {
      throw new AppError(409, 'EMAIL_EXISTS', 'A user with this email already exists');
    }

    const bank = await Bank.create({
      name: data.name,
      type: data.type,
      city: data.city,
      district: data.district,
      address: data.address,
      phone: data.phone,
      lat: data.lat,
      lng: data.lng,
      isActive: true,
    });

    const passwordHash = await bcrypt.hash(data.password, 10);
    const user = await User.create({
      name: data.officerName,
      email: data.email,
      passwordHash,
      role: 'bank',
      bank: bank._id,
      isActive: true,
    });

    await recordAudit({
      actor: req.authUser!.id,
      actorName: req.authUser!.name,
      actorRole: 'admin',
      action: 'admin.bank_created',
      entity: 'Bank',
      entityId: bank._id.toString(),
      meta: { bankName: bank.name, city: bank.city, userEmail: user.email },
    });

    res.status(201).json({ bank, account: { userId: user._id, email: user.email } });
  } catch (err) {
    next(err);
  }
});

router.patch('/banks/:id/status', async (req, res, next) => {
  try {
    const { isActive } = parseWithZod(toggleStatusSchema, req.body);
    const bank = await Bank.findByIdAndUpdate(
      req.params.id,
      { $set: { isActive } },
      { new: true },
    );
    if (!bank) throw new AppError(404, 'BANK_NOT_FOUND', 'Bank not found');

    await User.updateMany({ bank: bank._id, role: 'bank' }, { $set: { isActive } });

    await recordAudit({
      actor: req.authUser!.id,
      actorName: req.authUser!.name,
      actorRole: 'admin',
      action: isActive ? 'admin.bank_activated' : 'admin.bank_deactivated',
      entity: 'Bank',
      entityId: bank._id.toString(),
      meta: { bankName: bank.name },
    });

    res.json({ bank });
  } catch (err) {
    next(err);
  }
});

router.post('/banks/:id/reset-password', async (req, res, next) => {
  try {
    const { newPassword } = parseWithZod(resetPasswordSchema, req.body);
    const bank = await Bank.findById(req.params.id);
    if (!bank) throw new AppError(404, 'BANK_NOT_FOUND', 'Bank not found');

    const passwordHash = await bcrypt.hash(newPassword, 10);
    const updatedUser = await User.findOneAndUpdate(
      { bank: bank._id, role: 'bank' },
      { $set: { passwordHash, failedAttempts: 0, lockUntil: null } },
      { new: true },
    );

    if (!updatedUser) {
      throw new AppError(404, 'USER_NOT_FOUND', 'No login user found for this bank');
    }

    await recordAudit({
      actor: req.authUser!.id,
      actorName: req.authUser!.name,
      actorRole: 'admin',
      action: 'admin.password_reset',
      entity: 'User',
      entityId: updatedUser._id.toString(),
      meta: { bankName: bank.name, email: updatedUser.email },
    });

    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

function generateStrongBankPassword(cityCode: string): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  const digits = '23456789';
  const syms = '!@#$%';
  const prefix = (cityCode.replace(/[^A-Za-z]/g, '').slice(0, 3) || 'TN').toUpperCase();
  let core = '';
  for (let i = 0; i < 6; i++) {
    core += chars[crypto.randomInt(0, chars.length)];
  }
  const d = digits[crypto.randomInt(0, digits.length)] + digits[crypto.randomInt(0, digits.length)];
  const s = syms[crypto.randomInt(0, syms.length)];
  return `${prefix}-${core}${d}${s}`;
}

router.post('/banks/rotate-all-passwords', async (req, res, next) => {
  try {
    const [banks, bankUsers] = await Promise.all([
      Bank.find({}).sort({ city: 1, name: 1 }).lean(),
      User.find({ role: 'bank' }),
    ]);

    const userByBank = new Map(bankUsers.map((u) => [u.bank?.toString(), u]));
    const credentials: Array<{
      bankName: string;
      city: string;
      district: string;
      type: string;
      email: string;
      password: string;
    }> = [];

    for (const bank of banks) {
      const user = userByBank.get(bank._id.toString());
      if (!user) continue;

      const password = generateStrongBankPassword(bank.city);
      user.passwordHash = await bcrypt.hash(password, 10);
      user.failedAttempts = 0;
      user.lockUntil = null;
      await user.save();

      credentials.push({
        bankName: bank.name,
        city: bank.city,
        district: bank.district,
        type: bank.type,
        email: user.email,
        password,
      });
    }

    await recordAudit({
      actor: req.authUser!.id,
      actorName: req.authUser!.name,
      actorRole: 'admin',
      action: 'admin.credentials_rotated_batch',
      entity: 'User',
      meta: { bankAccountsRotated: credentials.length },
    });

    res.json({
      adminEmail: req.authUser!.email,
      generatedAt: new Date().toISOString(),
      credentials,
    });
  } catch (err) {
    next(err);
  }
});

// 3. Read-only Inventory across all banks
router.get('/inventory', async (req, res, next) => {
  try {
    const { bankId, bloodGroup, component, expiryStatus } = req.query as Record<string, string>;
    const settings = await getOrCreateSettings();

    const query: Record<string, unknown> = {};
    if (bankId && mongoose.Types.ObjectId.isValid(bankId)) {
      query.bank = new mongoose.Types.ObjectId(bankId);
    }
    if (bloodGroup && BLOOD_GROUPS.includes(bloodGroup as never)) {
      query.bloodGroup = bloodGroup;
    }
    if (component && COMPONENTS.includes(component as never)) {
      query.component = component;
    }

    const batches = await InventoryBatch.find(query)
      .populate('bank', 'name city district type')
      .sort({ expiryDate: 1 })
      .limit(500)
      .lean();

    const now = Date.now();
    const mapped = batches
      .map((b) => {
        const hoursLeft = (new Date(b.expiryDate).getTime() - now) / 3600000;
        const win = settings.expiryWindowsHours[b.component];
        let status: 'expired' | 'discarded' | 'expiring' | 'healthy';
        if (b.discardedAt && b.units === 0) status = 'discarded';
        else if (hoursLeft <= 0) status = 'expired';
        else if (hoursLeft <= win) status = 'expiring';
        else status = 'healthy';

        return {
          ...b,
          availableUnits: status === 'expired' ? 0 : Math.max(b.units - b.reservedUnits, 0),
          hoursLeft: Number(hoursLeft.toFixed(1)),
          status,
        };
      })
      .filter((b) => {
        if (!expiryStatus || expiryStatus === 'all') return true;
        return b.status === expiryStatus;
      });

    res.json({ batches: mapped, expiryWindowsHours: settings.expiryWindowsHours });
  } catch (err) {
    next(err);
  }
});

// 4. All Transfers & All Requests
router.get('/transfers', async (req, res, next) => {
  try {
    const { status, search } = req.query as Record<string, string>;
    const query: Record<string, unknown> = {};
    if (status && status !== 'all') query.status = status;

    const docs = await Transfer.find(query)
      .populate('sourceBank', 'name city district type')
      .populate('destinationBank', 'name city district type')
      .sort({ createdAt: -1 })
      .limit(200)
      .lean();

    const term = (search || '').trim().toLowerCase();
    const transfers = term
      ? docs.filter((t) => {
          const s = t.sourceBank as unknown as { name: string; city: string };
          const d = t.destinationBank as unknown as { name: string; city: string };
          return (
            t.code.toLowerCase().includes(term) ||
            t.bloodGroup.toLowerCase().includes(term) ||
            t.component.toLowerCase().includes(term) ||
            s?.name?.toLowerCase().includes(term) ||
            d?.name?.toLowerCase().includes(term)
          );
        })
      : docs;

    res.json({ transfers });
  } catch (err) {
    next(err);
  }
});

router.get('/requests', async (req, res, next) => {
  try {
    const { status, search } = req.query as Record<string, string>;
    const query: Record<string, unknown> = {};
    if (status && status !== 'all') query.status = status;

    const docs = await BloodRequest.find(query)
      .populate('requesterBank', 'name city district type')
      .populate('fulfilledBy', 'name city district')
      .populate('targetBanks', 'name city')
      .sort({ createdAt: -1 })
      .limit(200)
      .lean();

    const term = (search || '').trim().toLowerCase();
    const requests = term
      ? docs.filter((r) => {
          const rb = r.requesterBank as unknown as { name: string; city: string };
          return (
            r.bloodGroup.toLowerCase().includes(term) ||
            r.component.toLowerCase().includes(term) ||
            r.urgency.toLowerCase().includes(term) ||
            rb?.name?.toLowerCase().includes(term)
          );
        })
      : docs;

    res.json({ requests });
  } catch (err) {
    next(err);
  }
});

// 5. Analytics (with 7/30/90 day selector)
router.get('/analytics', async (req, res, next) => {
  try {
    const daysRaw = parseInt(String(req.query.days || '30'), 10);
    const days = [7, 30, 90].includes(daysRaw) ? daysRaw : 30;
    const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
    const now = new Date();

    const [completedTransfers, expiredBatches, discardedBatches, requestsInRange] = await Promise.all([
      Transfer.find({
        status: 'completed',
        completedAt: { $gte: since },
      }).lean(),
      InventoryBatch.find({
        expiryDate: { $gte: since, $lte: now },
        units: { $gt: 0 },
      }).lean(),
      InventoryBatch.find({
        discardedAt: { $gte: since },
        discardedUnits: { $gt: 0 },
      }).lean(),
      BloodRequest.find({
        createdAt: { $gte: since },
      }).lean(),
    ]);

    const unitsSaved = completedTransfers
      .filter((t) => t.origin === 'recommendation')
      .reduce((s, t) => s + t.units, 0);
    const totalTransferredUnits = completedTransfers.reduce((s, t) => s + t.units, 0);

    const expiredUnits = expiredBatches.reduce((s, b) => s + Math.max(b.units - b.reservedUnits, 0), 0);
    const discardedUnits = discardedBatches.reduce((s, b) => s + (b.discardedUnits || 0), 0);
    const wastedUnits = expiredUnits + discardedUnits;

    const wasteReductionPct =
      unitsSaved + wastedUnits > 0
        ? Number(((unitsSaved / (unitsSaved + wastedUnits)) * 100).toFixed(1))
        : 100;

    // Daily trend buckets
    const trendMap = new Map<string, { date: string; unitsSaved: number; totalUnits: number; count: number }>();
    for (let i = days - 1; i >= 0; i--) {
      const d = new Date(Date.now() - i * 24 * 60 * 60 * 1000);
      const key = d.toISOString().slice(0, 10);
      trendMap.set(key, { date: key, unitsSaved: 0, totalUnits: 0, count: 0 });
    }

    for (const t of completedTransfers) {
      const key = new Date(t.completedAt || t.createdAt).toISOString().slice(0, 10);
      const bucket = trendMap.get(key);
      if (bucket) {
        bucket.totalUnits += t.units;
        bucket.count += 1;
        if (t.origin === 'recommendation') bucket.unitsSaved += t.units;
      }
    }

    const demandByBloodGroup = BLOOD_GROUPS.map((bg) => {
      const requestedUnits = requestsInRange
        .filter((r) => r.bloodGroup === bg)
        .reduce((s, r) => s + r.units, 0);
      const transferredUnits = completedTransfers
        .filter((t) => t.bloodGroup === bg)
        .reduce((s, t) => s + t.units, 0);
      return {
        bloodGroup: bg,
        requestedUnits,
        transferredUnits,
      };
    });

    res.json({
      days,
      summary: {
        unitsSaved,
        totalTransferredUnits,
        completedTransfersCount: completedTransfers.length,
        expiredUnits,
        discardedUnits,
        wastedUnits,
        wasteReductionPct,
      },
      transferTrend: Array.from(trendMap.values()),
      demandByBloodGroup,
    });
  } catch (err) {
    next(err);
  }
});

// 6. Engine Settings
router.get('/settings', async (_req, res, next) => {
  try {
    const settings = await getOrCreateSettings();
    res.json({ settings });
  } catch (err) {
    next(err);
  }
});

router.put('/settings', async (req, res, next) => {
  try {
    const data = parseWithZod(updateSettingsSchema, req.body);
    const settings = await getOrCreateSettings();

    settings.weights = data.weights;
    settings.expiryWindowsHours = data.expiryWindowsHours;
    settings.maxRadiusKm = data.maxRadiusKm;
    settings.avgSpeedKmph = data.avgSpeedKmph;
    settings.roadFactor = data.roadFactor;
    settings.safetyBufferHours = data.safetyBufferHours;
    await settings.save();

    await recordAudit({
      actor: req.authUser!.id,
      actorName: req.authUser!.name,
      actorRole: 'admin',
      action: 'admin.settings_updated',
      entity: 'Settings',
      entityId: settings._id.toString(),
      meta: data,
    });

    emitToAllBanks('settings:updated', { settings });
    res.json({ settings });
  } catch (err) {
    next(err);
  }
});

// 7. Audit Log Viewer
router.get('/audit-logs', async (req, res, next) => {
  try {
    const { role, action, page = '1', limit = '25' } = req.query as Record<string, string>;
    const query: Record<string, unknown> = {};
    if (role && ['admin', 'bank', 'system'].includes(role)) {
      query.actorRole = role;
    }
    if (action && action.trim()) {
      query.action = { $regex: action.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' };
    }

    const pageNum = Math.max(parseInt(page, 10) || 1, 1);
    const pageSize = Math.min(Math.max(parseInt(limit, 10) || 25, 1), 100);

    const [logs, total] = await Promise.all([
      AuditLog.find(query)
        .sort({ createdAt: -1 })
        .skip((pageNum - 1) * pageSize)
        .limit(pageSize)
        .lean(),
      AuditLog.countDocuments(query),
    ]);

    res.json({
      logs,
      pagination: {
        page: pageNum,
        limit: pageSize,
        total,
        totalPages: Math.max(Math.ceil(total / pageSize), 1),
      },
    });
  } catch (err) {
    next(err);
  }
});

export default router;
