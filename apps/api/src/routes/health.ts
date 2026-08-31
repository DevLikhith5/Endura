import { Hono } from 'hono';
import type { AppEnv } from '../index';

export const healthRoutes = new Hono<AppEnv>()
  .get('/healthz', (c) => c.json({ ok: true, data: { status: 'ok' } }))
  .get('/readyz', async (c) => {
    try {
      await c.env.DB.prepare('SELECT 1').first();
      return c.json({ ok: true, data: { status: 'ready' } });
    } catch {
      return c.json({ ok: false, error: { code: 'not_ready', message: 'D1 unavailable' } }, 503);
    }
  });
