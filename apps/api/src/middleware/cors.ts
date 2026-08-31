import { createMiddleware } from 'hono/factory';
import type { AppEnv } from '../index';

export const corsMiddleware = createMiddleware<AppEnv>(async (c, next) => {
  const origin = c.req.header('origin');
  const allowed = (c.env.CORS_ORIGIN ?? '*')
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);

  const isAllowed = allowed.includes('*') || (origin && allowed.includes(origin));

  const headers: Record<string, string> = {};
  if (isAllowed) {
    headers['access-control-allow-origin'] = origin ?? '*';
    headers['access-control-allow-credentials'] = 'true';
  }
  headers['access-control-allow-methods'] = 'GET,POST,OPTIONS';
  headers['access-control-allow-headers'] =
    'content-type,authorization,x-approval-token,idempotency-key';
  headers['access-control-max-age'] = '86400';

  if (c.req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers });
  }

  for (const [key, value] of Object.entries(headers)) {
    c.header(key, value);
  }
  return next();
});
