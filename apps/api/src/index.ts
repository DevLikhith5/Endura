import { Hono } from 'hono';
import { secureHeaders } from 'hono/secure-headers';
import { logger } from 'hono/logger';

import type { Env, SubAgentMessage } from './env';
import { corsMiddleware } from './middleware/cors';
import { healthRoutes } from './routes/health';
import { runsRoutes } from './routes/runs';
import { approvalsRoutes } from './routes/approvals';
import { costsRoutes } from './routes/costs';
import { liveRoutes } from './routes/live';
import { handleQueueBatch } from './queue/consumer';

export { AgentRunWorkflow } from './workflows/agent-run';
export { LiveRunDO } from './do/live';

export type AppEnv = { Bindings: Env; Variables: { requestId: string } };

const app = new Hono<AppEnv>();

app.use('*', (c, next) => {
  c.set('requestId', crypto.randomUUID());
  return next();
});
// Mount the WebSocket upgrade route before header-injecting middleware:
// a 101 response has immutable headers, so secureHeaders/cors must not touch it.
app.route('/api', liveRoutes);

app.use('*', logger());
app.use('*', secureHeaders());
app.use('*', corsMiddleware);

app.route('/', healthRoutes);
app.route('/api', runsRoutes);
app.route('/api', approvalsRoutes);
app.route('/api', costsRoutes);

app.notFound((c) =>
  c.json(
    {
      ok: false,
      error: { code: 'not_found', message: 'Not found' },
      requestId: c.get('requestId'),
    },
    404
  )
);

app.onError((err, c) => {
  console.error('[unhandled]', err);
  return c.json(
    {
      ok: false,
      error: { code: 'internal', message: 'Internal server error' },
      requestId: c.get('requestId'),
    },
    500
  );
});

export default {
  fetch: app.fetch,
  async queue(batch: MessageBatch<SubAgentMessage>, env: Env): Promise<void> {
    await handleQueueBatch(batch, env);
  },
};
