import express from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import {
  BLOOD_GROUPS,
  COMPONENTS,
  DEFAULT_PAR_LEVELS,
  REQUEST_URGENCIES,
  type BloodComponent,
  type BloodGroup,
} from '../config/constants.ts';
import { Bank } from '../models/Bank.ts';
import { BloodRequest } from '../models/BloodRequest.ts';
import { DismissedRecommendation } from '../models/DismissedRecommendation.ts';
import { InventoryBatch } from '../models/InventoryBatch.ts';
import { ParLevel } from '../models/ParLevel.ts';
import { getOrCreateSettings } from '../models/Settings.ts';
import { Transfer } from '../models/Transfer.ts';
import { requireAuth, requireRole } from '../middleware/auth.ts';
import { AppError, parseWithZod } from '../middleware/errorHandler.ts';
import { haversineKm } from '../engine/scoring.ts';
import { recordAudit } from '../services/auditService.ts';
import {
  generateIncomingRecommendationsForBank,
  generateRecommendationsForBank,
} from '../services/recommendations.ts';
import {
  acceptTransfer,
  cancelTransfer,
  declineTransfer,
  dispatchTransfer,
  initiateRecommendationTransfer,
  initiateRequestTransfer,
  receiveTransfer,
} from '../services/transferService.ts';
import { withDbTransaction } from '../services/txHelper.ts';
import { emitToAdmin, emitToAllBanks, emitToBank } from '../socket.ts';

const router = express.Router();

// All /api/bank/* routes strictly require authenticated bank users
router.use(requireAuth, requireRole('bank'));

const createBatchSchema = z.object({
  batchCode: z.string().min(2).max(40).trim(),
  bloodGroup: z.enum(BLOOD_GROUPS),
  component: z.enum(COMPONENTS),
  units: z.number().int().min(1).max(500),
  collectedAt: z.string().datetime().or(z.string().min(8)),
  expiryDate: z.string().datetime().or(z.string().min(8)),
});

const updateBatchSchema = z.object({
  bloodGroup: z.enum(BLOOD_GROUPS).optional(),
  component: z.enum(COMPONENTS).optional(),
  units: z.number().int().min(0).max(500).optional(),
  collectedAt: z.string().min(8).optional(),
  expiryDate: z.string().min(8).optional(),
});

const discardBatchSchema = z.object({
  reason: z.string().min(3).max(240).trim(),
});

const parLevelsSchema = z.object({
  items: z.array(
    z.object({
      bloodGroup: z.enum(BLOOD_GROUPS),
      component: z.enum(COMPONENTS),
      parUnits: z.number().int().min(1).max(500),
    }),
  ),
});

const csvImportSchema = z.object({
  rows: z.array(createBatchSchema).min(1).max(200),
});

const initiateTransferSchema = z.object({
  destinationBankId: z.string().min(12),
  batchId: z.string().min(12),
  recipientBloodGroup: z.enum(BLOOD_GROUPS),
  units: z.number().int().min(1).max(200),
  distanceKm: z.number().min(0),
  etaMinutes: z.number().min(0),
  idempotencyKey: z.string().max(120).optional(),
  scoreSnapshot: z.object({
    totalScore: z.number(),
    priority: z.enum(['Critical', 'High', 'Normal']),
    compatibilityType: z.enum(['exact', 'substitute']),
    isUniversalDonorSubstitute: z.boolean(),
    recipientBloodGroup: z.enum(BLOOD_GROUPS),
    criteria: z.object({
      expiry: z.object({ raw: z.number(), normalized: z.number(), weight: z.number(), contribution: z.number() }),
      deficit: z.object({ raw: z.number(), normalized: z.number(), weight: z.number(), contribution: z.number() }),
      compatibility: z.object({ raw: z.number(), normalized: z.number(), weight: z.number(), contribution: z.number() }),
      distance: z.object({ raw: z.number(), normalized: z.number(), weight: z.number(), contribution: z.number() }),
      quantity: z.object({ raw: z.number(), normalized: z.number(), weight: z.number(), contribution: z.number() }),
    }),
  }),
});

const createRequestSchema = z.object({
  bloodGroup: z.enum(BLOOD_GROUPS),
  component: z.enum(COMPONENTS),
  units: z.number().int().min(1).max(200),
  urgency: z.enum(REQUEST_URGENCIES),
  neededBy: z.string().min(8),
  targetScope: z.enum(['all_nearby', 'specific']),
  targetBanks: z.array(z.string()).optional().default([]),
});

const respondRequestSchema = z.object({
  decision: z.enum(['accept', 'decline']),
  reason: z.string().max(240).trim().optional(),
});

const reasonSchema = z.object({
  reason: z.string().min(2).max(240).trim(),
});

const updateProfileSchema = z.object({
  phone: z.string().min(6).max(30).trim(),
  address: z.string().min(5).max(300).trim(),
});

function getActorMeta(req: express.Request) {
  return {
    userId: req.authUser!.id,
    userName: req.authUser!.name,
    userRole: req.authUser!.role,
    bankId: req.authUser!.bankId!,
  };
}

function escapeCsvCell(val: string | number): string {
  const str = String(val);
  // Prevent CSV formula injection
  const safe = /^[=+\-@]/.test(str) ? `'${str}` : str;
  if (safe.includes(',') || safe.includes('"') || safe.includes('\n')) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

// 1. Dashboard
router.get('/dashboard', async (req, res, next) => {
  try {
    const bankId = req.authUser!.bankId!;
    const bankObjId = new mongoose.Types.ObjectId(bankId);
    const now = new Date();

    const [settings, batches, parDocs, recommendations, incomingRecommendations, activeTransfers, incomingOffers, openRequests] =
      await Promise.all([
        getOrCreateSettings(),
        InventoryBatch.find({ bank: bankObjId, expiryDate: { $gt: now } })
          .sort({ expiryDate: 1 })
          .lean(),
        ParLevel.find({ bank: bankObjId }).lean(),
        generateRecommendationsForBank(bankId),
        generateIncomingRecommendationsForBank(bankId),
        Transfer.countDocuments({
          $or: [{ sourceBank: bankObjId }, { destinationBank: bankObjId }],
          status: { $in: ['initiated', 'accepted', 'in_transit'] },
        }),
        Transfer.countDocuments({
          destinationBank: bankObjId,
          status: 'initiated',
        }),
        BloodRequest.find({
          status: 'open',
          requesterBank: { $ne: bankObjId },
          neededBy: { $gt: now },
        }).lean(),
      ]);

    // Filter incoming requests relevant to this bank
    const bankDoc = await Bank.findById(bankObjId).lean();
    const otherBanks = await Bank.find({ isActive: true }).lean();
    const bankCoords = new Map(otherBanks.map((b) => [b._id.toString(), b]));
    let pendingIncomingRequestsCount = 0;

    for (const r of openRequests) {
      const alreadyDeclined = r.responses.some(
        (resp) => resp.bank.toString() === bankId && resp.decision === 'decline',
      );
      if (alreadyDeclined) continue;
      if (r.targetScope === 'specific') {
        if (r.targetBanks.some((tb) => tb.toString() === bankId)) {
          pendingIncomingRequestsCount++;
        }
      } else if (bankDoc) {
        const reqBank = bankCoords.get(r.requesterBank.toString());
        if (reqBank) {
          const dist = haversineKm(bankDoc.lat, bankDoc.lng, reqBank.lat, reqBank.lng) * settings.roadFactor;
          if (dist <= settings.maxRadiusKm) {
            pendingIncomingRequestsCount++;
          }
        }
      }
    }

    const parMap = new Map(parDocs.map((p) => [`${p.bloodGroup}|${p.component}`, p.parUnits]));

    const stockByGroupComponent: Array<{
      bloodGroup: BloodGroup;
      component: BloodComponent;
      availableUnits: number;
      reservedUnits: number;
      parUnits: number;
    }> = [];

    const totals = new Map<string, { avail: number; res: number }>();
    let totalAvailableUnits = 0;
    let totalReservedUnits = 0;

    const expiringSoon: Array<{
      _id: string;
      batchCode: string;
      bloodGroup: BloodGroup;
      component: BloodComponent;
      availableUnits: number;
      reservedUnits: number;
      expiryDate: string;
      hoursLeft: number;
    }> = [];

    for (const b of batches) {
      const avail = Math.max(b.units - b.reservedUnits, 0);
      totalAvailableUnits += avail;
      totalReservedUnits += b.reservedUnits;

      const key = `${b.bloodGroup}|${b.component}`;
      const prev = totals.get(key) || { avail: 0, res: 0 };
      totals.set(key, { avail: prev.avail + avail, res: prev.res + b.reservedUnits });

      const hoursLeft = (new Date(b.expiryDate).getTime() - now.getTime()) / 3600000;
      const win = settings.expiryWindowsHours[b.component];
      if (avail > 0 && hoursLeft > 0 && hoursLeft <= win) {
        expiringSoon.push({
          _id: b._id.toString(),
          batchCode: b.batchCode,
          bloodGroup: b.bloodGroup,
          component: b.component,
          availableUnits: avail,
          reservedUnits: b.reservedUnits,
          expiryDate: new Date(b.expiryDate).toISOString(),
          hoursLeft: Number(hoursLeft.toFixed(1)),
        });
      }
    }

    for (const component of COMPONENTS) {
      for (const bloodGroup of BLOOD_GROUPS) {
        const key = `${bloodGroup}|${component}`;
        const t = totals.get(key) || { avail: 0, res: 0 };
        const parUnits = parMap.get(key) ?? DEFAULT_PAR_LEVELS[component][bloodGroup];
        stockByGroupComponent.push({
          bloodGroup,
          component,
          availableUnits: t.avail,
          reservedUnits: t.res,
          parUnits,
        });
      }
    }

    res.json({
      kpis: {
        totalAvailableUnits,
        totalReservedUnits,
        expiringSoonCount: expiringSoon.length,
        expiringSoonUnits: expiringSoon.reduce((s, e) => s + e.availableUnits, 0),
        openRecommendationsCount: recommendations.length,
        incomingRecommendationsCount: incomingRecommendations.length,
        pendingIncomingRequestsCount,
        pendingIncomingOffersCount: incomingOffers,
        activeTransfersCount: activeTransfers,
      },
      stockByGroupComponent,
      expiringSoon,
      expiryWindowsHours: settings.expiryWindowsHours,
    });
  } catch (err) {
    next(err);
  }
});

// 2. Inventory CRUD, Discard, CSV Import/Export
router.get('/inventory', async (req, res, next) => {
  try {
    const bankId = req.authUser!.bankId!;
    const { component, bloodGroup, status, search, sortBy, sortDir } = req.query as Record<string, string>;
    const settings = await getOrCreateSettings();

    const query: Record<string, unknown> = { bank: new mongoose.Types.ObjectId(bankId) };
    if (component && COMPONENTS.includes(component as BloodComponent)) {
      query.component = component;
    }
    if (bloodGroup && BLOOD_GROUPS.includes(bloodGroup as BloodGroup)) {
      query.bloodGroup = bloodGroup;
    }
    if (search && search.trim()) {
      query.batchCode = { $regex: search.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' };
    }

    const sortField = ['expiryDate', 'units', 'collectedAt'].includes(sortBy) ? sortBy : 'expiryDate';
    const sortOrder = sortDir === 'desc' ? -1 : 1;

    const batches = await InventoryBatch.find(query)
      .sort({ [sortField]: sortOrder })
      .lean();

    const now = Date.now();
    const mapped = batches
      .map((b) => {
        const expMs = new Date(b.expiryDate).getTime();
        const hoursLeft = (expMs - now) / 3600000;
        const windowH = settings.expiryWindowsHours[b.component];
        const availableUnits = Math.max(b.units - b.reservedUnits, 0);

        let batchStatus: 'expired' | 'discarded' | 'expiring' | 'healthy';
        if (b.discardedAt && b.units === 0) {
          batchStatus = 'discarded';
        } else if (hoursLeft <= 0) {
          batchStatus = 'expired';
        } else if (hoursLeft <= windowH) {
          batchStatus = 'expiring';
        } else {
          batchStatus = 'healthy';
        }

        return {
          ...b,
          _id: b._id.toString(),
          bank: b.bank.toString(),
          availableUnits: batchStatus === 'expired' ? 0 : availableUnits,
          hoursLeft: Number(hoursLeft.toFixed(1)),
          status: batchStatus,
        };
      })
      .filter((b) => {
        if (!status || status === 'all') return true;
        return b.status === status;
      });

    res.json({ batches: mapped, expiryWindowsHours: settings.expiryWindowsHours });
  } catch (err) {
    next(err);
  }
});

router.post('/inventory', async (req, res, next) => {
  try {
    const bankId = req.authUser!.bankId!;
    const data = parseWithZod(createBatchSchema, req.body);

    const collectedAt = new Date(data.collectedAt);
    const expiryDate = new Date(data.expiryDate);
    if (Number.isNaN(collectedAt.getTime()) || Number.isNaN(expiryDate.getTime())) {
      throw new AppError(400, 'INVALID_DATES', 'Invalid collection or expiry date');
    }
    if (expiryDate <= collectedAt) {
      throw new AppError(400, 'INVALID_DATES', 'Expiry date must be after collection date');
    }

    const batch = await InventoryBatch.create({
      bank: bankId,
      batchCode: data.batchCode,
      bloodGroup: data.bloodGroup,
      component: data.component,
      units: data.units,
      reservedUnits: 0,
      collectedAt,
      expiryDate,
      origin: 'collected',
      createdBy: req.authUser!.id,
    });

    await recordAudit({
      actor: req.authUser!.id,
      actorName: req.authUser!.name,
      actorRole: 'bank',
      actorBank: bankId,
      action: 'inventory.created',
      entity: 'InventoryBatch',
      entityId: batch._id.toString(),
      meta: { batchCode: batch.batchCode, bloodGroup: batch.bloodGroup, component: batch.component, units: batch.units },
    });

    emitToAllBanks('inventory:updated', { bankId });
    emitToAdmin('inventory:updated', { bankId });

    res.status(201).json({ batch });
  } catch (err) {
    next(err);
  }
});

router.patch('/inventory/:id', async (req, res, next) => {
  try {
    const bankId = req.authUser!.bankId!;
    const data = parseWithZod(updateBatchSchema, req.body);

    const batch = await InventoryBatch.findOne({ _id: req.params.id, bank: bankId });
    if (!batch) {
      throw new AppError(404, 'BATCH_NOT_FOUND', 'Inventory batch not found');
    }

    if (data.units !== undefined && data.units < batch.reservedUnits) {
      throw new AppError(
        409,
        'RESERVED_UNITS_CONFLICT',
        `Cannot reduce units below currently reserved units (${batch.reservedUnits})`,
      );
    }

    if (data.bloodGroup) batch.bloodGroup = data.bloodGroup;
    if (data.component) batch.component = data.component;
    if (data.units !== undefined) batch.units = data.units;
    if (data.collectedAt) batch.collectedAt = new Date(data.collectedAt);
    if (data.expiryDate) batch.expiryDate = new Date(data.expiryDate);

    if (batch.expiryDate <= batch.collectedAt) {
      throw new AppError(400, 'INVALID_DATES', 'Expiry date must be after collection date');
    }

    await batch.save();

    await recordAudit({
      actor: req.authUser!.id,
      actorName: req.authUser!.name,
      actorRole: 'bank',
      actorBank: bankId,
      action: 'inventory.updated',
      entity: 'InventoryBatch',
      entityId: batch._id.toString(),
      meta: { batchCode: batch.batchCode, units: batch.units },
    });

    emitToAllBanks('inventory:updated', { bankId });
    emitToAdmin('inventory:updated', { bankId });

    res.json({ batch });
  } catch (err) {
    next(err);
  }
});

router.post('/inventory/:id/discard', async (req, res, next) => {
  try {
    const bankId = req.authUser!.bankId!;
    const { reason } = parseWithZod(discardBatchSchema, req.body);

    const batch = await InventoryBatch.findOne({ _id: req.params.id, bank: bankId });
    if (!batch) {
      throw new AppError(404, 'BATCH_NOT_FOUND', 'Inventory batch not found');
    }

    const unreserved = Math.max(batch.units - batch.reservedUnits, 0);
    if (unreserved === 0 && batch.reservedUnits > 0) {
      throw new AppError(409, 'RESERVED_CONFLICT', 'All units in this batch are currently reserved in active transfers');
    }

    batch.discardedUnits += unreserved;
    batch.units = batch.reservedUnits;
    batch.discardReason = reason;
    batch.discardedAt = new Date();
    await batch.save();

    await recordAudit({
      actor: req.authUser!.id,
      actorName: req.authUser!.name,
      actorRole: 'bank',
      actorBank: bankId,
      action: 'inventory.discarded',
      entity: 'InventoryBatch',
      entityId: batch._id.toString(),
      meta: { batchCode: batch.batchCode, discardedUnits: unreserved, reason },
    });

    emitToAllBanks('inventory:updated', { bankId });
    emitToAdmin('inventory:updated', { bankId });

    res.json({ batch });
  } catch (err) {
    next(err);
  }
});

router.post('/inventory/:id/mark-expired', async (req, res, next) => {
  try {
    const bankId = req.authUser!.bankId!;
    const batch = await InventoryBatch.findOne({ _id: req.params.id, bank: bankId });
    if (!batch) {
      throw new AppError(404, 'BATCH_NOT_FOUND', 'Inventory batch not found');
    }
    if (batch.reservedUnits > 0) {
      throw new AppError(409, 'RESERVED_CONFLICT', 'Cannot mark a batch with active reservations as expired');
    }
    batch.expiryDate = new Date(Date.now() - 1000);
    await batch.save();

    await recordAudit({
      actor: req.authUser!.id,
      actorName: req.authUser!.name,
      actorRole: 'bank',
      actorBank: bankId,
      action: 'inventory.marked_expired',
      entity: 'InventoryBatch',
      entityId: batch._id.toString(),
      meta: { batchCode: batch.batchCode },
    });

    emitToAllBanks('inventory:updated', { bankId });
    emitToAdmin('inventory:updated', { bankId });

    res.json({ batch });
  } catch (err) {
    next(err);
  }
});

router.post('/inventory/import-csv', async (req, res, next) => {
  try {
    const bankId = req.authUser!.bankId!;
    const { rows } = parseWithZod(csvImportSchema, req.body);

    const docs = rows.map((r) => ({
      bank: bankId,
      batchCode: r.batchCode,
      bloodGroup: r.bloodGroup,
      component: r.component,
      units: r.units,
      reservedUnits: 0,
      collectedAt: new Date(r.collectedAt),
      expiryDate: new Date(r.expiryDate),
      origin: 'collected' as const,
      createdBy: req.authUser!.id,
    }));

    const inserted = await InventoryBatch.insertMany(docs, { ordered: false });

    await recordAudit({
      actor: req.authUser!.id,
      actorName: req.authUser!.name,
      actorRole: 'bank',
      actorBank: bankId,
      action: 'inventory.csv_imported',
      entity: 'InventoryBatch',
      meta: { count: inserted.length },
    });

    emitToAllBanks('inventory:updated', { bankId });
    emitToAdmin('inventory:updated', { bankId });

    res.status(201).json({ importedCount: inserted.length });
  } catch (err) {
    next(err);
  }
});

router.get('/inventory/export-csv', async (req, res, next) => {
  try {
    const bankId = req.authUser!.bankId!;
    const batches = await InventoryBatch.find({ bank: bankId }).sort({ expiryDate: 1 }).lean();

    const header = [
      'Batch Code',
      'Blood Group',
      'Component',
      'Total Units',
      'Reserved Units',
      'Available Units',
      'Origin',
      'Collected At',
      'Expiry Date',
      'Discarded Units',
      'Discard Reason',
    ].join(',');

    const now = Date.now();
    const lines = batches.map((b) => {
      const isExp = new Date(b.expiryDate).getTime() <= now;
      const avail = isExp ? 0 : Math.max(b.units - b.reservedUnits, 0);
      return [
        escapeCsvCell(b.batchCode),
        escapeCsvCell(b.bloodGroup),
        escapeCsvCell(b.component),
        escapeCsvCell(b.units),
        escapeCsvCell(b.reservedUnits),
        escapeCsvCell(avail),
        escapeCsvCell(b.origin),
        escapeCsvCell(new Date(b.collectedAt).toISOString()),
        escapeCsvCell(new Date(b.expiryDate).toISOString()),
        escapeCsvCell(b.discardedUnits || 0),
        escapeCsvCell(b.discardReason || ''),
      ].join(',');
    });

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="pulselink-inventory.csv"');
    res.send([header, ...lines].join('\n'));
  } catch (err) {
    next(err);
  }
});

// 3. Par Levels
router.get('/par-levels', async (req, res, next) => {
  try {
    const bankId = req.authUser!.bankId!;
    const docs = await ParLevel.find({ bank: bankId }).lean();
    const map = new Map(docs.map((d) => [`${d.bloodGroup}|${d.component}`, d.parUnits]));

    const items: Array<{ bloodGroup: BloodGroup; component: BloodComponent; parUnits: number }> = [];
    for (const component of COMPONENTS) {
      for (const bloodGroup of BLOOD_GROUPS) {
        items.push({
          bloodGroup,
          component,
          parUnits: map.get(`${bloodGroup}|${component}`) ?? DEFAULT_PAR_LEVELS[component][bloodGroup],
        });
      }
    }

    res.json({ items });
  } catch (err) {
    next(err);
  }
});

router.put('/par-levels', async (req, res, next) => {
  try {
    const bankId = req.authUser!.bankId!;
    const bankObjId = new mongoose.Types.ObjectId(bankId);
    const { items } = parseWithZod(parLevelsSchema, req.body);

    const ops = items.map((item) => ({
      updateOne: {
        filter: { bank: bankObjId, bloodGroup: item.bloodGroup, component: item.component },
        update: { $set: { parUnits: item.parUnits } },
        upsert: true,
      },
    }));

    await ParLevel.bulkWrite(ops);

    await recordAudit({
      actor: req.authUser!.id,
      actorName: req.authUser!.name,
      actorRole: 'bank',
      actorBank: bankId,
      action: 'par_levels.updated',
      entity: 'ParLevel',
      meta: { updatedCount: items.length },
    });

    emitToAllBanks('inventory:updated', { bankId });
    emitToAdmin('inventory:updated', { bankId });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

// 4. Recommendations
router.get('/recommendations', async (req, res, next) => {
  try {
    const bankId = req.authUser!.bankId!;
    const [recommendations, incomingRecommendations, settings] = await Promise.all([
      generateRecommendationsForBank(bankId),
      generateIncomingRecommendationsForBank(bankId),
      getOrCreateSettings(),
    ]);
    res.json({
      recommendations,
      incomingRecommendations,
      settings: {
        weights: settings.weights,
        expiryWindowsHours: settings.expiryWindowsHours,
        maxRadiusKm: settings.maxRadiusKm,
        avgSpeedKmph: settings.avgSpeedKmph,
        roadFactor: settings.roadFactor,
        safetyBufferHours: settings.safetyBufferHours,
      },
    });
  } catch (err) {
    next(err);
  }
});

router.post('/recommendations/:key/dismiss', async (req, res, next) => {
  try {
    const bankId = req.authUser!.bankId!;
    const key = req.params.key;
    const expiresAt = new Date(Date.now() + 12 * 60 * 60 * 1000); // 12 hours

    await DismissedRecommendation.findOneAndUpdate(
      { bank: bankId, recommendationKey: key },
      { $set: { expiresAt } },
      { upsert: true, new: true },
    );

    res.json({ ok: true, expiresAt });
  } catch (err) {
    next(err);
  }
});

// 5. Blood Requests (Incoming Requests, Incoming Offers, My Requests)
router.get('/requests', async (req, res, next) => {
  try {
    const bankId = req.authUser!.bankId!;
    const bankObjId = new mongoose.Types.ObjectId(bankId);
    const [myBank, settings, allActiveBanks, myRequests, candidateIncoming, incomingOffers] =
      await Promise.all([
        Bank.findById(bankObjId).lean(),
        getOrCreateSettings(),
        Bank.find({ isActive: true }).lean(),
        BloodRequest.find({ requesterBank: bankObjId })
          .populate('requesterBank', 'name city district type')
          .populate('fulfilledBy', 'name city district type')
          .populate('targetBanks', 'name city')
          .populate('responses.bank', 'name city')
          .sort({ createdAt: -1 })
          .lean(),
        BloodRequest.find({
          requesterBank: { $ne: bankObjId },
          $or: [
            { targetScope: 'all_nearby' },
            { targetBanks: bankObjId },
          ],
        })
          .populate('requesterBank', 'name city district type phone lat lng')
          .populate('fulfilledBy', 'name city')
          .sort({ createdAt: -1 })
          .lean(),
        Transfer.find({
          destinationBank: bankObjId,
          status: 'initiated',
        })
          .populate('sourceBank', 'name city district type phone')
          .populate('destinationBank', 'name city district type')
          .sort({ createdAt: -1 })
          .lean(),
      ]);

    const incomingRequests = candidateIncoming
      .filter((r) => {
        if (r.targetScope === 'specific') {
          return r.targetBanks.some((tb) => tb.toString() === bankId);
        }
        const reqBank = r.requesterBank as unknown as { lat: number; lng: number } | null;
        if (!myBank || !reqBank) return false;
        const dist = haversineKm(myBank.lat, myBank.lng, reqBank.lat, reqBank.lng) * settings.roadFactor;
        return dist <= settings.maxRadiusKm;
      })
      .map((r) => {
        const reqBank = r.requesterBank as unknown as { lat: number; lng: number };
        const distKm = myBank
          ? Number(
              (haversineKm(myBank.lat, myBank.lng, reqBank.lat, reqBank.lng) * settings.roadFactor).toFixed(1),
            )
          : 0;
        const myResponse = r.responses.find((resp) => resp.bank.toString() === bankId) || null;
        return {
          ...r,
          distanceKm: distKm,
          myResponse,
        };
      });

    res.json({
      incomingRequests,
      incomingOffers,
      myRequests,
      nearbyBanks: allActiveBanks.filter((b) => b._id.toString() !== bankId),
    });
  } catch (err) {
    next(err);
  }
});

router.post('/requests', async (req, res, next) => {
  try {
    const bankId = req.authUser!.bankId!;
    const data = parseWithZod(createRequestSchema, req.body);

    const neededBy = new Date(data.neededBy);
    if (Number.isNaN(neededBy.getTime()) || neededBy <= new Date()) {
      throw new AppError(400, 'INVALID_DATE', 'Needed-by date/time must be in the future');
    }

    if (data.targetScope === 'specific' && data.targetBanks.length === 0) {
      throw new AppError(400, 'MISSING_TARGETS', 'Select at least one target bank');
    }

    const cleanedTargets = data.targetBanks.filter((id) => id !== bankId);

    const created = await BloodRequest.create({
      requesterBank: bankId,
      bloodGroup: data.bloodGroup,
      component: data.component,
      units: data.units,
      urgency: data.urgency,
      neededBy,
      targetScope: data.targetScope,
      targetBanks: data.targetScope === 'specific' ? cleanedTargets : [],
      status: 'open',
      createdBy: req.authUser!.id,
    });

    await recordAudit({
      actor: req.authUser!.id,
      actorName: req.authUser!.name,
      actorRole: 'bank',
      actorBank: bankId,
      action: 'request.created',
      entity: 'BloodRequest',
      entityId: created._id.toString(),
      meta: { bloodGroup: data.bloodGroup, component: data.component, units: data.units, urgency: data.urgency },
    });

    // Broadcast to target banks & admin
    if (data.targetScope === 'specific') {
      for (const tid of cleanedTargets) {
        emitToBank(tid, 'request:updated', { requestId: created._id.toString() });
      }
    } else {
      const [myBank, settings, others] = await Promise.all([
        Bank.findById(bankId).lean(),
        getOrCreateSettings(),
        Bank.find({ _id: { $ne: bankId }, isActive: true }).lean(),
      ]);
      if (myBank) {
        for (const other of others) {
          const dist = haversineKm(myBank.lat, myBank.lng, other.lat, other.lng) * settings.roadFactor;
          if (dist <= settings.maxRadiusKm) {
            emitToBank(other._id.toString(), 'request:updated', { requestId: created._id.toString() });
          }
        }
      }
    }
    emitToBank(bankId, 'request:updated', { requestId: created._id.toString() });
    emitToAdmin('request:updated', { requestId: created._id.toString() });

    res.status(201).json({ request: created });
  } catch (err) {
    next(err);
  }
});

router.post('/requests/:id/respond', async (req, res, next) => {
  try {
    const bankId = req.authUser!.bankId!;
    const { decision, reason } = parseWithZod(respondRequestSchema, req.body);

    const requestDoc = await BloodRequest.findById(req.params.id);
    if (!requestDoc) {
      throw new AppError(404, 'REQUEST_NOT_FOUND', 'Blood request not found');
    }
    if (requestDoc.requesterBank.toString() === bankId) {
      throw new AppError(400, 'SELF_RESPONSE', 'Cannot respond to your own request');
    }
    if (requestDoc.targetScope === 'specific' && !requestDoc.targetBanks.some((b) => b.toString() === bankId)) {
      throw new AppError(403, 'FORBIDDEN', 'This request was not addressed to your bank');
    }

    if (decision === 'decline') {
      const updated = await BloodRequest.findOneAndUpdate(
        {
          _id: requestDoc._id,
          status: 'open',
          'responses.bank': { $ne: new mongoose.Types.ObjectId(bankId) },
        },
        {
          $push: {
            responses: {
              bank: new mongoose.Types.ObjectId(bankId),
              decision: 'decline',
              reason: reason || 'Insufficient stock',
              at: new Date(),
            },
          },
        },
        { new: true },
      );

      if (!updated) {
        throw new AppError(409, 'REQUEST_CLOSED', 'Request is no longer open or already responded to');
      }

      await recordAudit({
        actor: req.authUser!.id,
        actorName: req.authUser!.name,
        actorRole: 'bank',
        actorBank: bankId,
        action: 'request.declined',
        entity: 'BloodRequest',
        entityId: requestDoc._id.toString(),
        meta: { reason },
      });

      emitToBank(requestDoc.requesterBank.toString(), 'request:updated', { requestId: requestDoc._id.toString() });
      emitToBank(bankId, 'request:updated', { requestId: requestDoc._id.toString() });
      emitToAdmin('request:updated', { requestId: requestDoc._id.toString() });

      res.json({ request: updated });
      return;
    }

    // Accept: atomically claim open request and reserve FEFO stock from responder
    let rollbackStock: (() => Promise<void>) | undefined;

    const result = await withDbTransaction(
      async (session) => {
        const claimed = await BloodRequest.findOneAndUpdate(
          {
            _id: requestDoc._id,
            status: 'open',
          },
          {
            $set: {
              status: 'fulfilled',
              fulfilledBy: new mongoose.Types.ObjectId(bankId),
            },
            $push: {
              responses: {
                bank: new mongoose.Types.ObjectId(bankId),
                decision: 'accept',
                reason: reason || 'Fulfilling via FEFO stock',
                at: new Date(),
              },
            },
          },
          { new: true, session },
        );

        if (!claimed) {
          throw new AppError(409, 'REQUEST_ALREADY_HANDLED', 'This request was already fulfilled or closed');
        }

        const { transfer, rollback } = await initiateRequestTransfer({
          sourceBankId: bankId,
          destinationBankId: requestDoc.requesterBank.toString(),
          bloodGroup: requestDoc.bloodGroup,
          component: requestDoc.component,
          units: requestDoc.units,
          requestId: requestDoc._id.toString(),
          actor: getActorMeta(req),
          session,
        });
        rollbackStock = rollback;

        claimed.transferRef = transfer._id;
        await claimed.save({ session });

        await recordAudit({
          actor: req.authUser!.id,
          actorName: req.authUser!.name,
          actorRole: 'bank',
          actorBank: bankId,
          action: 'request.accepted',
          entity: 'BloodRequest',
          entityId: claimed._id.toString(),
          meta: { transferCode: transfer.code, units: transfer.units },
          session,
        });

        return { request: claimed, transfer };
      },
      async () => {
        if (rollbackStock) await rollbackStock();
        await BloodRequest.updateOne(
          { _id: requestDoc._id, fulfilledBy: bankId },
          { $set: { status: 'open', fulfilledBy: null } },
        );
      },
    );

    const requesterId = requestDoc.requesterBank.toString();
    emitToBank(requesterId, 'request:updated', { requestId: requestDoc._id.toString() });
    emitToBank(bankId, 'request:updated', { requestId: requestDoc._id.toString() });
    emitToBank(requesterId, 'transfer:updated', { transferId: result.transfer._id.toString() });
    emitToBank(bankId, 'transfer:updated', { transferId: result.transfer._id.toString() });
    emitToBank(bankId, 'inventory:updated', { bankId });
    emitToAdmin('request:updated', { requestId: requestDoc._id.toString() });
    emitToAdmin('transfer:updated', { transferId: result.transfer._id.toString() });

    res.json(result);
  } catch (err) {
    next(err);
  }
});

router.post('/requests/:id/cancel', async (req, res, next) => {
  try {
    const bankId = req.authUser!.bankId!;
    const updated = await BloodRequest.findOneAndUpdate(
      { _id: req.params.id, requesterBank: bankId, status: 'open' },
      { $set: { status: 'cancelled' } },
      { new: true },
    );

    if (!updated) {
      throw new AppError(404, 'REQUEST_NOT_FOUND', 'Open request not found for this bank');
    }

    await recordAudit({
      actor: req.authUser!.id,
      actorName: req.authUser!.name,
      actorRole: 'bank',
      actorBank: bankId,
      action: 'request.cancelled',
      entity: 'BloodRequest',
      entityId: updated._id.toString(),
    });

    emitToBank(bankId, 'request:updated', { requestId: updated._id.toString() });
    emitToAdmin('request:updated', { requestId: updated._id.toString() });

    res.json({ request: updated });
  } catch (err) {
    next(err);
  }
});

// 6. Transfers (Scoped to own sourceBank or destinationBank)
router.get('/transfers', async (req, res, next) => {
  try {
    const bankId = req.authUser!.bankId!;
    const bankObjId = new mongoose.Types.ObjectId(bankId);
    const { status, direction, search, page = '1', limit = '15' } = req.query as Record<string, string>;

    const baseFilter: Record<string, unknown> = {};
    if (direction === 'sent') {
      baseFilter.sourceBank = bankObjId;
    } else if (direction === 'received') {
      baseFilter.destinationBank = bankObjId;
    } else {
      baseFilter.$or = [{ sourceBank: bankObjId }, { destinationBank: bankObjId }];
    }

    if (status && status !== 'all') {
      baseFilter.status = status;
    }

    const allDocs = await Transfer.find(baseFilter)
      .populate('sourceBank', 'name city district type')
      .populate('destinationBank', 'name city district type')
      .sort({ createdAt: -1 })
      .lean();

    const searchTerm = (search || '').trim().toLowerCase();
    const filtered = searchTerm
      ? allDocs.filter((t) => {
          const src = t.sourceBank as unknown as { name: string; city: string };
          const dst = t.destinationBank as unknown as { name: string; city: string };
          return (
            t.code.toLowerCase().includes(searchTerm) ||
            t.bloodGroup.toLowerCase().includes(searchTerm) ||
            t.component.toLowerCase().includes(searchTerm) ||
            t.status.toLowerCase().includes(searchTerm) ||
            src?.name?.toLowerCase().includes(searchTerm) ||
            dst?.name?.toLowerCase().includes(searchTerm)
          );
        })
      : allDocs;

    const pageNum = Math.max(parseInt(page, 10) || 1, 1);
    const pageSize = Math.min(Math.max(parseInt(limit, 10) || 15, 1), 100);
    const total = filtered.length;
    const paginated = filtered.slice((pageNum - 1) * pageSize, pageNum * pageSize);

    res.json({
      transfers: paginated,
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

router.post('/transfers', async (req, res, next) => {
  try {
    const bankId = req.authUser!.bankId!;
    const data = parseWithZod(initiateTransferSchema, req.body);

    const transfer = await initiateRecommendationTransfer({
      sourceBankId: bankId,
      destinationBankId: data.destinationBankId,
      batchId: data.batchId,
      recipientBloodGroup: data.recipientBloodGroup,
      units: data.units,
      scoreSnapshot: data.scoreSnapshot,
      distanceKm: data.distanceKm,
      etaMinutes: data.etaMinutes,
      idempotencyKey: data.idempotencyKey,
      actor: getActorMeta(req),
    });

    res.status(201).json({ transfer });
  } catch (err) {
    next(err);
  }
});

router.post('/transfers/:id/accept', async (req, res, next) => {
  try {
    const transfer = await acceptTransfer(req.params.id, req.authUser!.bankId!, getActorMeta(req));
    res.json({ transfer });
  } catch (err) {
    next(err);
  }
});

router.post('/transfers/:id/decline', async (req, res, next) => {
  try {
    const { reason } = parseWithZod(reasonSchema, req.body);
    const transfer = await declineTransfer(req.params.id, req.authUser!.bankId!, reason, getActorMeta(req));
    res.json({ transfer });
  } catch (err) {
    next(err);
  }
});

router.post('/transfers/:id/dispatch', async (req, res, next) => {
  try {
    const transfer = await dispatchTransfer(req.params.id, req.authUser!.bankId!, getActorMeta(req));
    res.json({ transfer });
  } catch (err) {
    next(err);
  }
});

router.post('/transfers/:id/receive', async (req, res, next) => {
  try {
    const transfer = await receiveTransfer(req.params.id, req.authUser!.bankId!, getActorMeta(req));
    res.json({ transfer });
  } catch (err) {
    next(err);
  }
});

router.post('/transfers/:id/cancel', async (req, res, next) => {
  try {
    const { reason } = parseWithZod(reasonSchema, req.body);
    const transfer = await cancelTransfer(req.params.id, req.authUser!.bankId!, reason, getActorMeta(req));
    res.json({ transfer });
  } catch (err) {
    next(err);
  }
});

// 7. Profile & Directory
router.get('/profile', async (req, res, next) => {
  try {
    const bank = await Bank.findById(req.authUser!.bankId!).lean();
    if (!bank) throw new AppError(404, 'BANK_NOT_FOUND', 'Bank not found');
    res.json({ bank });
  } catch (err) {
    next(err);
  }
});

router.patch('/profile', async (req, res, next) => {
  try {
    const data = parseWithZod(updateProfileSchema, req.body);
    const bank = await Bank.findByIdAndUpdate(
      req.authUser!.bankId!,
      { $set: { phone: data.phone, address: data.address } },
      { new: true },
    );
    if (!bank) throw new AppError(404, 'BANK_NOT_FOUND', 'Bank not found');

    await recordAudit({
      actor: req.authUser!.id,
      actorName: req.authUser!.name,
      actorRole: 'bank',
      actorBank: req.authUser!.bankId!,
      action: 'bank.profile_updated',
      entity: 'Bank',
      entityId: bank._id.toString(),
    });

    res.json({ bank });
  } catch (err) {
    next(err);
  }
});

router.get('/directory', async (req, res, next) => {
  try {
    const bankId = req.authUser!.bankId!;
    const [myBank, others, settings] = await Promise.all([
      Bank.findById(bankId).lean(),
      Bank.find({ _id: { $ne: bankId }, isActive: true }).sort({ city: 1, name: 1 }).lean(),
      getOrCreateSettings(),
    ]);

    const directory = others.map((b) => {
      const straightKm = myBank ? haversineKm(myBank.lat, myBank.lng, b.lat, b.lng) : 0;
      const distanceKm = Number((straightKm * settings.roadFactor).toFixed(1));
      return {
        _id: b._id.toString(),
        name: b.name,
        type: b.type,
        city: b.city,
        district: b.district,
        lat: b.lat,
        lng: b.lng,
        distanceKm,
      };
    });

    res.json({ banks: directory });
  } catch (err) {
    next(err);
  }
});

export default router;
