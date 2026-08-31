import { Hono } from 'hono';
import type { AppEnv } from '../index';

export const liveRoutes = new Hono<AppEnv>().get('/live/:runId', async (c) => {
  const runId = c.req.param('runId');
  const id = c.env.LIVE.idFromName(runId);
  const stub = c.env.LIVE.get(id);
  return stub.fetch(c.req.raw);
});
