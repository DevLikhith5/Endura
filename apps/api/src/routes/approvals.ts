import { Hono } from 'hono';
import {
  APPROVAL_EVENT_TYPE,
  RATE_LIMIT_ROUTE_APPROVALS,
  ResolveApprovalRequestSchema,
} from '@endura/shared';
import type { AppEnv } from '../index';
import { v, rateLimit } from '../middleware/validate';
import { requireApprovalToken } from '../middleware/auth';
import { resolveApproval } from '../db';

export const approvalsRoutes = new Hono<AppEnv>().post(
  '/approvals/:runId',
  requireApprovalToken,
  rateLimit('APPROVAL_RL', RATE_LIMIT_ROUTE_APPROVALS),
  v('json', ResolveApprovalRequestSchema),
  async (c) => {
    const runId = c.req.param('runId');
    const { resolution } = c.req.valid('json');

    const { resolved } = await resolveApproval(c.env, runId, resolution);
    if (!resolved) {
      return c.json(
        {
          ok: false,
          error: { code: 'not_waiting', message: 'No pending approval for this run' },
          requestId: c.get('requestId'),
        },
        409
      );
    }

    try {
      const instance = await c.env.AGENT_WORKFLOW.get(runId);
      await instance.sendEvent({ type: APPROVAL_EVENT_TYPE, payload: { resolution } });
    } catch {
      return c.json(
        {
          ok: false,
          error: { code: 'not_running', message: 'Run is not awaiting input' },
          requestId: c.get('requestId'),
        },
        409
      );
    }

    return c.json({ ok: true, data: { runId, resolution } });
  }
);
