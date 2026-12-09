import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import { createServer as createViteServer } from 'vite';
import { connectDB } from './server/config/db.ts';
import { env } from './server/config/env.ts';
import { csrfProtect } from './server/middleware/auth.ts';
import { errorHandler, sanitizeInputMiddleware } from './server/middleware/errorHandler.ts';
import adminRoutes from './server/routes/admin.ts';
import authRoutes from './server/routes/auth.ts';
import bankRoutes from './server/routes/bank.ts';
import { runSeed } from './server/seed.ts';
import { initSocket } from './server/socket.ts';

async function startServer() {
  await connectDB();
  await runSeed({ cliMode: false });

  const app = express();
  app.set('trust proxy', 1);

  // Security headers compatible with AI Studio iframe preview and OpenStreetMap Leaflet tiles
  app.use(
    helmet({
      contentSecurityPolicy: false,
      frameguard: false,
      crossOriginEmbedderPolicy: false,
    }),
  );

  // Strict CORS restricted to configured frontend origin (or same-origin)
  app.use(
    cors({
      origin: (origin, callback) => {
        if (!origin) return callback(null, true);
        if (env.frontendOrigin && origin === env.frontendOrigin) {
          return callback(null, true);
        }
        if (env.appUrl && origin === env.appUrl) {
          return callback(null, true);
        }
        if (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) {
          return callback(null, true);
        }
        if (/^https:\/\/ais-(dev|pre)-[a-z0-9-]+\..*run\.app$/.test(origin)) {
          return callback(null, true);
        }
        return callback(new Error('Not allowed by CORS'));
      },
      credentials: true,
    }),
  );

  app.use(express.json({ limit: '1mb' }));
  app.use(cookieParser());
  app.use(sanitizeInputMiddleware);

  // Health endpoint
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'pulselink' });
  });

  // CSRF check on mutating API routes
  app.use('/api', csrfProtect);

  app.use('/api/auth', authRoutes);
  app.use('/api/bank', bankRoutes);
  app.use('/api/admin', adminRoutes);

  // JSON 404 for unknown API routes
  app.use('/api', (_req, res) => {
    res.status(404).json({
      error: { code: 'NOT_FOUND', message: 'API route not found' },
    });
  });

  app.use(errorHandler);

  const httpServer = http.createServer(app);
  initSocket(httpServer);

  const isProd = process.env.NODE_ENV === 'production' && fs.existsSync(path.resolve(process.cwd(), 'dist/index.html'));

  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  httpServer.listen(env.port, '0.0.0.0', () => {
    console.log(`[PulseLink] Server listening on http://0.0.0.0:${env.port}`);
  });
}

startServer().catch((err) => {
  console.error('[PulseLink] Fatal startup error:', err);
  process.exit(1);
});
