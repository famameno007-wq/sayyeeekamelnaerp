import 'dotenv/config';
import http from 'http';
import express from 'express';
import { createServer as createViteServer } from 'vite';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createClient } from '@supabase/supabase-js';
import adminUsersHandler from './api/admin/users.ts';
import accountPasswordHandler from './api/account/password.ts';
import deleteReceptionHandler from './api/receptions/delete.ts';
import deletePurchaseHandler from './api/purchases/delete.ts';
import deleteStockHandler from './api/stock/delete.ts';
import movementHandler from './api/movement.ts';
import healthHandler from './api/health.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function getSupabaseProbeConfig() {
  const url = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '')
    .trim()
    .replace(/\/rest\/v1\/?$/, '');
  const anonKey = (process.env.VITE_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY || '').trim();
  const serviceKey = (
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.SUPABASE_SERVICE_KEY ||
    ''
  ).trim();
  return { url, anonKey, serviceKey, configured: Boolean(url && (anonKey || serviceKey)) };
}

async function startServer() {
  const app = express();
  const httpServer = http.createServer(app);
  const isProd = process.env.NODE_ENV === 'production';
  const PORT = Number(process.env.PORT) || Number(process.env.DEV_PORT) || 3000;

  app.disable('x-powered-by');
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    if (isProd) {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
      res.setHeader(
        'Content-Security-Policy',
        "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; img-src 'self' data: blob: https:; connect-src 'self' https://*.supabase.co wss://*.supabase.co; frame-ancestors 'self' https://aistudio.google.com https://*.google.com; object-src 'none'; base-uri 'self'"
      );
    }
    if (req.path.startsWith('/api/')) {
      res.setHeader('Cache-Control', 'no-store');
    }
    next();
  });

  app.use(express.json({ limit: '1mb' }));

  app.get('/healthz', (_req, res) => {
    res.status(200).json({
      status: 'ok',
      service: 'oliverpa-erp',
      timestamp: new Date().toISOString(),
    });
  });

  app.get('/api/health', (req, res) => healthHandler(req, res));

  app.get('/api/supabase/status', async (req, res) => {
    const cfg = getSupabaseProbeConfig();
    if (!cfg.configured) {
      return res.status(200).json({
        success: false,
        configured: false,
        canRead: false,
        timestamp: new Date().toISOString(),
      });
    }

    const authHeader = String(req.headers?.authorization || '');
    const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    if (!bearerToken || !cfg.anonKey) {
      return res.status(200).json({
        success: true,
        configured: true,
        canRead: false,
        authRequired: !bearerToken,
        timestamp: new Date().toISOString(),
      });
    }

    try {
      const userClient = createClient(cfg.url, cfg.anonKey, {
        auth: { autoRefreshToken: false, persistSession: false },
        global: { headers: { Authorization: `Bearer ${bearerToken}` } },
      });
      const { error } = await userClient.from('tanks').select('id').limit(1);
      if (error) {
        console.error('Supabase status check error:', error.message);
      }
      return res.status(200).json({
        success: !error,
        configured: true,
        canRead: !error,
        timestamp: new Date().toISOString(),
      });
    } catch (e: any) {
      console.error('Supabase status network error:', e?.message || e);
      return res.status(200).json({
        success: false,
        configured: true,
        canRead: false,
        timestamp: new Date().toISOString(),
      });
    }
  });

  // Admin user & RBAC management (uses SUPABASE_SERVICE_ROLE_KEY)
  app.all('/api/admin/users', (req, res) => adminUsersHandler(req, res));

  // Self-service password change without email confirmation
  app.all('/api/account/password', (req, res) => accountPasswordHandler(req, res));

  // Delete bon de réception (cascade cleanup without reusing document sequence numbers)
  app.all('/api/receptions/delete', (req, res) => deleteReceptionHandler(req, res));

  // Delete bon d'achat (restores spent money without reusing BON-ACH sequence numbers)
  app.all('/api/purchases/delete', (req, res) => deletePurchaseHandler(req, res));

  // Delete stock movement bon from Historique (without reusing document sequence numbers)
  app.all('/api/stock/delete', (req, res) => deleteStockHandler(req, res));

  // Backward-compatible movement endpoints (/api/movement + legacy aliases)
  app.post(['/api/movement', '/api/mouvement', '/api/mouvements', '/api/movements'], (req, res) =>
    movementHandler(req, res)
  );

  if (!isProd) {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        ws: { server: httpServer },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(__dirname, 'dist');
    if (fs.existsSync(distPath)) {
      app.use(
        express.static(distPath, {
          setHeaders(res, filePath) {
            if (filePath.endsWith(`${path.sep}sw.js`) || filePath.endsWith(`${path.sep}manifest.webmanifest`)) {
              res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
            }
          },
        })
      );
      app.get('*', (req, res) => {
        if (req.path.startsWith('/api/')) {
          return res.status(404).json({ success: false, error: 'Endpoint API non trouvé' });
        }
        res.sendFile(path.join(distPath, 'index.html'));
      });
    }
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Serveur OLIVERPA ERP démarré sur http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Erreur démarrage serveur:', err);
  process.exit(1);
});
