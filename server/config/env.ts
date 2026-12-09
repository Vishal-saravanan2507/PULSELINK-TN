import crypto from 'node:crypto';
import dotenv from 'dotenv';

dotenv.config();

// Ephemeral dev fallback ensures no hardcoded JWT secret exists in source code.
const EPHEMERAL_DEV_SECRET = crypto.randomBytes(32).toString('hex');

export const env = {
  nodeEnv: process.env.NODE_ENV || 'development',
  port: Number(process.env.PORT || 3000),
  mongodbUri: process.env.MONGODB_URI?.trim() || '',
  frontendOrigin: process.env.FRONTEND_ORIGIN?.trim() || '',
  appUrl: process.env.APP_URL?.trim() || '',
  jwtSecret: process.env.JWT_SECRET?.trim() || EPHEMERAL_DEV_SECRET,
  hasExplicitJwtSecret: Boolean(process.env.JWT_SECRET?.trim()),
  cookieSameSite: (process.env.COOKIE_SAMESITE?.trim() || 'strict').toLowerCase() as
    | 'strict'
    | 'lax'
    | 'none',
  adminEmail: process.env.ADMIN_EMAIL?.trim().toLowerCase() || '',
  adminPassword: process.env.ADMIN_PASSWORD || '',
  bankDemoPassword: process.env.BANK_DEMO_PASSWORD || '',
};
