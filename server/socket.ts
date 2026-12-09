import type { Server as HttpServer } from 'node:http';
import { Server as SocketIOServer } from 'socket.io';
import { AUTH_COOKIE_NAME, verifyAuthToken } from './middleware/auth.ts';
import { User } from './models/User.ts';
import { env } from './config/env.ts';

let io: SocketIOServer | null = null;

function parseCookieHeader(header: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) out[k] = decodeURIComponent(v);
  }
  return out;
}

export function initSocket(httpServer: HttpServer): SocketIOServer {
  const allowedOrigin = env.frontendOrigin || true;

  io = new SocketIOServer(httpServer, {
    cors: {
      origin: allowedOrigin,
      credentials: true,
    },
  });

  io.use(async (socket, next) => {
    try {
      const rawCookie = socket.handshake.headers.cookie || '';
      const parsed = parseCookieHeader(rawCookie);
      const token = parsed[AUTH_COOKIE_NAME];
      if (!token) {
        return next(new Error('Unauthorized'));
      }
      const decoded = verifyAuthToken(token);
      const user = await User.findById(decoded.sub).select('role bank isActive').lean();
      if (!user || !user.isActive) {
        return next(new Error('Unauthorized'));
      }
      socket.data.userId = user._id.toString();
      socket.data.role = user.role;
      socket.data.bankId = user.bank ? user.bank.toString() : null;
      return next();
    } catch {
      return next(new Error('Unauthorized'));
    }
  });

  io.on('connection', (socket) => {
    if (socket.data.role === 'admin') {
      socket.join('admin');
    } else if (socket.data.role === 'bank' && socket.data.bankId) {
      socket.join(`bank:${socket.data.bankId}`);
    }
  });

  return io;
}

export function getIO(): SocketIOServer | null {
  return io;
}

export function emitToBank(bankId: string, event: string, payload: unknown): void {
  io?.to(`bank:${bankId}`).emit(event, payload);
}

export function emitToAdmin(event: string, payload: unknown): void {
  io?.to('admin').emit(event, payload);
}

export function emitToAllBanks(event: string, payload: unknown): void {
  io?.emit(event, payload);
}
