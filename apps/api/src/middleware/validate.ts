import { zValidator } from '@hono/zod-validator';
import { createMiddleware } from 'hono/factory';
import type { z } from 'zod';
import type { AppEnv } from '../index';

export function v(target: 'json' | 'query' | 'param' | 'header', schema: z.ZodSchema) {
  return zValidator(target, schema, (result, c) => {
    if (!result.success) {
      return c.json(
        {
          ok: false,
          error: {
            code: 'invalid_request',
            message: 'Invalid request payload',
            issues: result.error.issues,
          },
          requestId: c.req.header('x-request-id'),
        },
        400
      );
    }
    return undefined;
  });
}

export const rateLimit = (binding: 'PUBLIC_RL' | 'APPROVAL_RL', route: string) =>
  createMiddleware<AppEnv>(async (c, next) => {
    const limiter = c.env[binding];
    const ip = c.req.header('cf-connecting-ip') ?? 'unknown';
    const key = `${ip}:${route}`;
    const { success } = await limiter.limit({ key });
    if (!success) {
      return c.json(
        {
          ok: false,
          error: { code: 'rate_limited', message: 'Too many requests' },
          requestId: c.get('requestId'),
        },
        429
      );
    }
    return next();
  });
