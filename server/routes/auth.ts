import express from 'express';
import rateLimit from 'express-rate-limit';
import bcrypt from 'bcrypt';
import { z } from 'zod';
import { env } from '../config/env.ts';
import { Bank } from '../models/Bank.ts';
import { User } from '../models/User.ts';
import {
  clearAuthCookie,
  requireAuth,
  setAuthCookie,
  signAuthToken,
} from '../middleware/auth.ts';
import { AppError, parseWithZod } from '../middleware/errorHandler.ts';
import { recordAudit } from '../services/auditService.ts';
import { TAMIL_NADU_BANKS } from '../seedData.ts';

const router = express.Router();

const MAX_FAILED_ATTEMPTS = 5;
const LOCK_DURATION_MS = 15 * 60 * 1000;

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: {
    error: {
      code: 'RATE_LIMITED',
      message: 'Too many login attempts from this IP. Please try again in 15 minutes.',
    },
  },
});

const loginSchema = z.object({
  email: z.string().email().trim().toLowerCase(),
  password: z.string().min(1),
});

const bootstrapSchema = z.object({
  name: z.string().min(2).max(80).default('State Blood Transfusion Administrator'),
  email: z.string().email().trim().toLowerCase(),
  password: z.string().min(8).max(128),
  demoBankPassword: z.string().min(8).max(128).optional().or(z.literal('')),
});

async function handleCredentialLogin(
  req: express.Request,
  res: express.Response,
  expectedRole: 'admin' | 'bank',
) {
  const { email, password } = parseWithZod(loginSchema, req.body);

  const user = await User.findOne({ email });
  if (!user) {
    throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password');
  }

  if (user.role !== expectedRole) {
    throw new AppError(
      403,
      'ROLE_PORTAL_MISMATCH',
      expectedRole === 'admin'
        ? 'This portal is restricted to the network administrator'
        : 'Administrators must sign in via the /admin/login portal',
    );
  }

  if (!user.isActive) {
    throw new AppError(403, 'ACCOUNT_INACTIVE', 'This account has been deactivated');
  }

  if (user.lockUntil && user.lockUntil.getTime() > Date.now()) {
    const minsLeft = Math.ceil((user.lockUntil.getTime() - Date.now()) / 60000);
    throw new AppError(
      423,
      'ACCOUNT_LOCKED',
      `Account locked due to multiple failed attempts. Try again in ${minsLeft} minute(s).`,
    );
  }

  const passwordValid = await bcrypt.compare(password, user.passwordHash);
  if (!passwordValid) {
    const nextAttempts = (user.failedAttempts || 0) + 1;
    const update: Record<string, unknown> = { failedAttempts: nextAttempts };
    if (nextAttempts >= MAX_FAILED_ATTEMPTS) {
      update.lockUntil = new Date(Date.now() + LOCK_DURATION_MS);
    }
    await User.updateOne({ _id: user._id }, { $set: update });

    await recordAudit({
      actor: user._id.toString(),
      actorName: user.name,
      actorRole: user.role,
      actorBank: user.bank ? user.bank.toString() : null,
      action: nextAttempts >= MAX_FAILED_ATTEMPTS ? 'auth.account_locked' : 'auth.login_failed',
      entity: 'User',
      entityId: user._id.toString(),
      meta: { email, attempts: nextAttempts },
    });

    if (nextAttempts >= MAX_FAILED_ATTEMPTS) {
      throw new AppError(
        423,
        'ACCOUNT_LOCKED',
        'Account locked for 15 minutes after 5 failed login attempts.',
      );
    }
    throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password');
  }

  let bankName: string | null = null;
  if (user.role === 'bank') {
    const bank = await Bank.findById(user.bank).lean();
    if (!bank || !bank.isActive) {
      throw new AppError(403, 'BANK_INACTIVE', 'Associated blood bank is currently inactive');
    }
    bankName = bank.name;
  }

  await User.updateOne(
    { _id: user._id },
    { $set: { failedAttempts: 0, lockUntil: null, lastLoginAt: new Date() } },
  );

  const token = signAuthToken({
    sub: user._id.toString(),
    role: user.role,
    bankId: user.bank ? user.bank.toString() : null,
  });

  setAuthCookie(req, res, token);

  await recordAudit({
    actor: user._id.toString(),
    actorName: user.name,
    actorRole: user.role,
    actorBank: user.bank ? user.bank.toString() : null,
    action: 'auth.login',
    entity: 'User',
    entityId: user._id.toString(),
    meta: { email },
  });

  res.json({
    user: {
      id: user._id.toString(),
      name: user.name,
      email: user.email,
      role: user.role,
      bankId: user.bank ? user.bank.toString() : null,
      bankName,
    },
  });
}

// Bank User Login
router.post('/login', loginLimiter, async (req, res, next) => {
  try {
    await handleCredentialLogin(req, res, 'bank');
  } catch (err) {
    next(err);
  }
});

// Single Admin Login
router.post('/admin/login', loginLimiter, async (req, res, next) => {
  try {
    await handleCredentialLogin(req, res, 'admin');
  } catch (err) {
    next(err);
  }
});

// Check whether first-run admin setup is required (only when no admin exists and env isn't set)
router.get('/admin/status', async (_req, res, next) => {
  try {
    const adminCount = await User.countDocuments({ role: 'admin' });
    const envConfigured = Boolean(env.adminEmail && env.adminPassword);
    res.json({
      needsBootstrap: adminCount === 0 && !envConfigured,
      adminExists: adminCount > 0,
      envConfigured,
    });
  } catch (err) {
    next(err);
  }
});

// One-time first-run admin claim when ADMIN_EMAIL/ADMIN_PASSWORD env vars are not yet set.
// Protected by MongoDB's unique partial index on { role: 'admin' } so a second admin can NEVER exist.
router.post('/admin/bootstrap', loginLimiter, async (req, res, next) => {
  try {
    if (env.adminEmail && env.adminPassword) {
      throw new AppError(
        403,
        'BOOTSTRAP_DISABLED',
        'Admin account is managed via server environment configuration',
      );
    }

    const existingAdmin = await User.findOne({ role: 'admin' });
    if (existingAdmin) {
      throw new AppError(409, 'ADMIN_EXISTS', 'An administrator account already exists');
    }

    const { name, email, password, demoBankPassword } = parseWithZod(bootstrapSchema, req.body);
    const passwordHash = await bcrypt.hash(password, 12);

    const adminUser = await User.create({
      name,
      email,
      passwordHash,
      role: 'admin',
      isActive: true,
    });

    // If a demoBankPassword was provided during first-run setup, initialize logins for banks lacking users
    if (demoBankPassword && demoBankPassword.length >= 8) {
      const bankPassHash = await bcrypt.hash(demoBankPassword, 10);
      const banks = await Bank.find({}).lean();
      const defByName = new Map(TAMIL_NADU_BANKS.map((d) => [d.name, d]));
      for (let i = 0; i < banks.length; i++) {
        const b = banks[i];
        const existingUser = await User.findOne({ bank: b._id });
        if (!existingUser) {
          const def = defByName.get(b.name);
          const slug = def
            ? def.emailSlug
            : `${b.city.toLowerCase().replace(/[^a-z0-9]+/g, '')}.${i + 1}`;
          await User.create({
            name: `${b.city} Blood Bank Officer`,
            email: `${slug}@pulselink.tn.gov.in`,
            passwordHash: bankPassHash,
            role: 'bank',
            bank: b._id,
            isActive: true,
          });
        }
      }
    }

    await recordAudit({
      actor: adminUser._id.toString(),
      actorName: adminUser.name,
      actorRole: 'admin',
      action: 'auth.admin_bootstrap',
      entity: 'User',
      entityId: adminUser._id.toString(),
      meta: { email },
    });

    const token = signAuthToken({
      sub: adminUser._id.toString(),
      role: 'admin',
      bankId: null,
    });
    setAuthCookie(req, res, token);

    res.status(201).json({
      user: {
        id: adminUser._id.toString(),
        name: adminUser.name,
        email: adminUser.email,
        role: adminUser.role,
        bankId: null,
        bankName: null,
      },
    });
  } catch (err) {
    next(err);
  }
});

router.post('/logout', (req, res) => {
  clearAuthCookie(req, res);
  res.json({ ok: true });
});

router.get('/me', requireAuth, (req, res) => {
  res.json({ user: req.authUser });
});

export default router;
