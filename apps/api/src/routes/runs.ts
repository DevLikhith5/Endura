import { Hono } from 'hono';
import {
  CreateRunRequestSchema,
  IDEMPOTENCY_KEY_HEADER,
  RATE_LIMIT_ROUTE_RUNS,
  type WorkflowParams,
} from '@endura/shared';
import type { AppEnv } from '../index';
import { v, rateLimit } from '../middleware/validate';
import {
  initRun,
  listRuns,
  getRun,
  listSteps,
  listChildRuns,
  getRunIdByIdempotencyKey,
  reserveIdempotencyKey,
  releaseIdempotencyKey,
} from '../db';

export const runsRoutes = new Hono<AppEnv>()
  .post(
    '/runs',
    rateLimit('PUBLIC_RL', RATE_LIMIT_ROUTE_RUNS),
    v('json', CreateRunRequestSchema),
    async (c) => {
      const { task } = c.req.valid('json');
      const idempotencyKey = c.req.header(IDEMPOTENCY_KEY_HEADER)?.trim();
      const runId = crypto.randomUUID();

      if (idempotencyKey) {
        const existing = await getRunIdByIdempotencyKey(c.env, idempotencyKey);
        if (existing) {
          return c.json({ ok: true, data: { runId: existing } });
        }
        const reserved = await reserveIdempotencyKey(c.env, idempotencyKey, runId);
        if (!reserved) {
          const winner = await getRunIdByIdempotencyKey(c.env, idempotencyKey);
          if (winner) return c.json({ ok: true, data: { runId: winner } });
        }
      }

      const params: WorkflowParams = { task, runId, parentRunId: null };

      await initRun(c.env, {
        id: runId,
        parentRunId: null,
        agentName: 'main',
        task,
        status: 'queued',
        startedAt: Date.now(),
      });

      try {
        await c.env.AGENT_WORKFLOW.create({ id: runId, params });
      } catch (err) {
        if (idempotencyKey) await releaseIdempotencyKey(c.env, idempotencyKey);
        throw err;
      }

      return c.json({ ok: true, data: { runId } }, 201);
    }
  )
  .get('/runs', async (c) => {
    const status = c.req.query('status');
    const runs = await listRuns(c.env, status);
    return c.json({ ok: true, data: { runs } });
  })
  .get('/runs/:id', async (c) => {
    const id = c.req.param('id');
    const [run, steps, subagents] = await Promise.all([
      getRun(c.env, id),
      listSteps(c.env, id),
      listChildRuns(c.env, id),
    ]);
    if (!run) {
      return c.json(
        {
          ok: false,
          error: { code: 'not_found', message: 'Run not found' },
          requestId: c.get('requestId'),
        },
        404
      );
    }
    return c.json({ ok: true, data: { run, steps, subagents } });
  })
  .get('/runs/:id/steps', async (c) => {
    const id = c.req.param('id');
    const steps = await listSteps(c.env, id);
    return c.json({ ok: true, data: { steps } });
  });
