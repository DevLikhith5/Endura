import { Hono } from 'hono';
import type { AppEnv } from '../index';
import { listDailyCosts } from '../db';

export const costsRoutes = new Hono<AppEnv>().get('/costs/daily', async (c) => {
  const daily = await listDailyCosts(c.env);
  return c.json({ ok: true, data: { daily } });
});
