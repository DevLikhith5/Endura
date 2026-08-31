import type { Env, SubAgentMessage } from '../env';

/**
 * Queue consumer for multi-agent fan-out. Each message starts a child
 * `AgentRunWorkflow` instance. Child ids are deterministic, so the create is
 * idempotent across redeliveries.
 */
export async function handleQueueBatch(
  batch: MessageBatch<SubAgentMessage>,
  env: Env
): Promise<void> {
  for (const message of batch.messages) {
    const { parentRunId, runId, childIndex, task } = message.body;

    const existing = await env.AGENT_WORKFLOW.get(runId).catch(() => null);
    if (existing) {
      message.ack();
      continue;
    }

    try {
      await env.AGENT_WORKFLOW.create({
        id: runId,
        params: { task, runId, parentRunId },
      });
      message.ack();
    } catch (err) {
      console.error('[queue] failed to spawn child workflow', { runId, childIndex, err });
      message.retry();
    }
  }
}
