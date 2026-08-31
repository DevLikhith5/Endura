import { createMiddleware } from 'hono/factory';
import { APPROVAL_HEADER } from '@endura/shared';
import type { AppEnv } from '../index';

export const requireApprovalToken = createMiddleware<AppEnv>(async (c, next) => {
  const expected = c.env.APPROVAL_TOKEN;
  if (!expected) {
    return c.json(
      {
        ok: false,
        error: { code: 'not_configured', message: 'Approval token not configured' },
        requestId: c.get('requestId'),
      },
      503
    );
  }
  const provided =
    c.req.header(APPROVAL_HEADER) ?? c.req.header('authorization')?.replace(/^Bearer\s+/i, '');
  if (provided !== expected) {
    return c.json(
      {
        ok: false,
        error: { code: 'unauthorized', message: 'Invalid approval token' },
        requestId: c.get('requestId'),
      },
      401
    );
  }
  return next();
});
