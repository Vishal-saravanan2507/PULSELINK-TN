import type { CookieOptions, NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.ts';
import type { UserRole } from '../config/constants.ts';
import { User } from '../models/User.ts';
import { Bank } from '../models/Bank.ts';
import { AppError } from './errorHandler.ts';

export const AUTH_COOKIE_NAME = 'pulselink_token';

export interface AuthUserContext {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  bankId: string | null;
  bankName: string | null;
}

declare global {
  namespace Express {
    interface Request {
      authUser?: AuthUserContext;
    }
  }
}

export interface JwtPayloadData {
  sub: string;
  role: UserRole;
  bankId?: string | null;
}

export function signAuthToken(payload: JwtPayloadData): string {
  return jwt.sign(payload, env.jwtSecret, { expiresIn: '12h' });
}

export function verifyAuthToken(token: string): JwtPayloadData {
  return jwt.verify(token, env.jwtSecret) as JwtPayloadData;
}

type PartitionedCookieOptions = CookieOptions & { partitioned?: boolean };

export function setAuthCookie(req: Request, res: Response, token: string): void {
  const isHttps =
    req.secure || String(req.headers['x-forwarded-proto'] || '').toLowerCase() === 'https';

  // Over plain HTTP (localhost), SameSite=Strict works natively.
  // Over HTTPS, respect COOKIE_SAMESITE=strict when configured; in cross-site HTTPS iframes,
  // SameSite=None; Secure; Partitioned preserves cookie delivery alongside strict Origin+CSRF checks.
  const useIframePartitioned = isHttps && process.env.COOKIE_SAMESITE?.toLowerCase() !== 'strict';

  const cookieOptions: PartitionedCookieOptions = {
    httpOnly: true,
    path: '/',
    maxAge: 12 * 60 * 60 * 1000,
    secure: isHttps,
    sameSite: useIframePartitioned ? 'none' : 'strict',
  };

  if (useIframePartitioned) {
    cookieOptions.partitioned = true;
  }

  res.cookie(AUTH_COOKIE_NAME, token, cookieOptions);
}

export function clearAuthCookie(req: Request, res: Response): void {
  const isHttps =
    req.secure || String(req.headers['x-forwarded-proto'] || '').toLowerCase() === 'https';
  const useIframePartitioned = isHttps && process.env.COOKIE_SAMESITE?.toLowerCase() !== 'strict';

  const cookieOptions: PartitionedCookieOptions = {
    httpOnly: true,
    path: '/',
    secure: isHttps,
    sameSite: useIframePartitioned ? 'none' : 'strict',
  };
  if (useIframePartitioned) {
    cookieOptions.partitioned = true;
  }
  res.clearCookie(AUTH_COOKIE_NAME, cookieOptions);
}

export function csrfProtect(req: Request, _res: Response, next: NextFunction): void {
  const method = req.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
    next();
    return;
  }

  const origin = req.headers.origin;
  const rawForwardedHost = req.headers['x-forwarded-host'] as string | undefined;
  const host = (rawForwardedHost ? rawForwardedHost.split(',')[0].trim() : '') || req.headers.host;
  const xRequestedWith = req.headers['x-requested-with'];

  if (origin && host) {
    try {
      const originHost = new URL(origin).host;
      const allowedOrigins = [host];
      if (env.frontendOrigin) {
        allowedOrigins.push(new URL(env.frontendOrigin).host);
      }
      if (env.appUrl) {
        allowedOrigins.push(new URL(env.appUrl).host);
      }
      if (!allowedOrigins.includes(originHost)) {
        next(new AppError(403, 'CSRF_FORBIDDEN', 'Origin mismatch on mutating request'));
        return;
      }
    } catch {
      next(new AppError(403, 'CSRF_FORBIDDEN', 'Invalid Origin header'));
      return;
    }
  } else if (!xRequestedWith && req.cookies?.[AUTH_COOKIE_NAME]) {
    next(new AppError(403, 'CSRF_FORBIDDEN', 'Missing CSRF protection header'));
    return;
  }

  next();
}

export async function requireAuth(req: Request, _res: Response, next: NextFunction): Promise<void> {
  try {
    const token = req.cookies?.[AUTH_COOKIE_NAME];
    if (!token) {
      throw new AppError(401, 'UNAUTHORIZED', 'Authentication required');
    }

    let decoded: JwtPayloadData;
    try {
      decoded = verifyAuthToken(token);
    } catch {
      throw new AppError(401, 'UNAUTHORIZED', 'Invalid or expired session');
    }

    const user = await User.findById(decoded.sub).select('-passwordHash').lean();
    if (!user || !user.isActive) {
      throw new AppError(401, 'UNAUTHORIZED', 'Account is inactive or unavailable');
    }

    let bankName: string | null = null;
    let bankId: string | null = null;

    if (user.role === 'bank') {
      if (!user.bank) {
        throw new AppError(403, 'FORBIDDEN', 'Bank user is not linked to a blood bank');
      }
      const bank = await Bank.findById(user.bank).lean();
      if (!bank || !bank.isActive) {
        throw new AppError(403, 'BANK_INACTIVE', 'Associated blood bank is deactivated');
      }
      bankId = bank._id.toString();
      bankName = bank.name;
    }

    req.authUser = {
      id: user._id.toString(),
      name: user.name,
      email: user.email,
      role: user.role,
      bankId,
      bankName,
    };
    next();
  } catch (err) {
    next(err);
  }
}

export function requireRole(role: UserRole) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.authUser) {
      next(new AppError(401, 'UNAUTHORIZED', 'Authentication required'));
      return;
    }
    if (req.authUser.role !== role) {
      next(new AppError(403, 'FORBIDDEN', `Access restricted to ${role} accounts`));
      return;
    }
    next();
  };
}
