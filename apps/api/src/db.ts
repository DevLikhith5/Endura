import type { Env } from './env';
import type { RunRecord, StepRecord, RunStatus, StepType, StepStatus } from '@endura/shared';

export interface NewRun {
  id: string;
  parentRunId: string | null;
  agentName: string;
  task: string;
  status: RunStatus;
  startedAt: number;
}

export async function initRun(env: Env, run: NewRun): Promise<void> {
  await env.DB.prepare(
    `INSERT INTO runs (id, parent_run_id, agent_name, task, status, started_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT (id) DO NOTHING`
  )
    .bind(run.id, run.parentRunId, run.agentName, run.task, run.status, run.startedAt)
    .run();
}

export async function setRunStatus(env: Env, runId: string, status: RunStatus): Promise<void> {
  await env.DB.prepare(`UPDATE runs SET status = ? WHERE id = ?`).bind(status, runId).run();
}

export async function finishRun(
  env: Env,
  runId: string,
  status: RunStatus,
  totalCostUsd: number,
  totalTokens: number,
  finalAnswer: string | null
): Promise<void> {
  await env.DB.prepare(
    `UPDATE runs
     SET status = ?, finished_at = ?, total_cost_usd = ?, total_tokens = ?, final_answer = ?
     WHERE id = ?`
  )
    .bind(status, Date.now(), totalCostUsd, totalTokens, finalAnswer, runId)
    .run();
}

export interface StepInput {
  id: string;
  runId: string;
  stepIndex: number;
  stepType: StepType;
  input?: unknown;
  output?: unknown;
  tokensUsed?: number | null;
  costUsd?: number | null;
  status: StepStatus;
  startedAt: number;
  finishedAt?: number | null;
  attempt: number;
}

export async function upsertStep(env: Env, step: StepInput): Promise<void> {
  const now = step.finishedAt ?? null;
  await env.DB.prepare(
    `INSERT INTO steps (id, run_id, step_index, step_type, input, output, tokens_used, cost_usd, status, started_at, finished_at, attempt)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (run_id, step_index) DO UPDATE SET
       output = excluded.output,
       tokens_used = excluded.tokens_used,
       cost_usd = excluded.cost_usd,
       status = excluded.status,
       finished_at = excluded.finished_at,
       attempt = excluded.attempt`
  )
    .bind(
      step.id,
      step.runId,
      step.stepIndex,
      step.stepType,
      step.input !== undefined ? JSON.stringify(step.input) : null,
      step.output !== undefined ? JSON.stringify(step.output) : null,
      step.tokensUsed ?? null,
      step.costUsd ?? null,
      step.status,
      step.startedAt,
      now,
      step.attempt
    )
    .run();
}

export async function getRun(env: Env, runId: string): Promise<RunRecord | null> {
  return (await env.DB.prepare('SELECT * FROM runs WHERE id = ?')
    .bind(runId)
    .first()) as RunRecord | null;
}

export async function listRuns(env: Env, status?: string): Promise<RunRecord[]> {
  if (status) {
    const res = await env.DB.prepare(
      'SELECT * FROM runs WHERE status = ? ORDER BY started_at DESC LIMIT 200'
    )
      .bind(status)
      .all();
    return res.results as RunRecord[];
  }
  const res = await env.DB.prepare('SELECT * FROM runs ORDER BY started_at DESC LIMIT 200').all();
  return res.results as RunRecord[];
}

export async function listSteps(env: Env, runId: string): Promise<StepRecord[]> {
  const res = await env.DB.prepare('SELECT * FROM steps WHERE run_id = ? ORDER BY step_index ASC')
    .bind(runId)
    .all();
  return res.results as StepRecord[];
}

export async function listChildRuns(env: Env, parentRunId: string): Promise<RunRecord[]> {
  const res = await env.DB.prepare(
    'SELECT * FROM runs WHERE parent_run_id = ? ORDER BY started_at ASC'
  )
    .bind(parentRunId)
    .all();
  return res.results as RunRecord[];
}

export interface NewApproval {
  id: string;
  runId: string;
  stepId: string;
  requestedAt: number;
}

export async function recordApproval(env: Env, approval: NewApproval): Promise<void> {
  await env.DB.prepare(
    `INSERT INTO approvals (id, run_id, step_id, requested_at) VALUES (?, ?, ?, ?)`
  )
    .bind(approval.id, approval.runId, approval.stepId, approval.requestedAt)
    .run();
}

export async function resolveApproval(
  env: Env,
  runId: string,
  resolution: 'approved' | 'rejected'
): Promise<{ resolved: boolean; stepId: string | null }> {
  const pending = await env.DB.prepare(
    'SELECT id, step_id FROM approvals WHERE run_id = ? AND resolved_at IS NULL ORDER BY requested_at DESC LIMIT 1'
  )
    .bind(runId)
    .first<{ id: string; step_id: string }>();
  if (!pending) return { resolved: false, stepId: null };
  await env.DB.prepare('UPDATE approvals SET resolved_at = ?, resolution = ? WHERE id = ?')
    .bind(Date.now(), resolution, pending.id)
    .run();
  return { resolved: true, stepId: pending.step_id };
}

export async function setExpectedSubagents(
  env: Env,
  runId: string,
  expected: number
): Promise<void> {
  await env.DB.prepare('UPDATE runs SET expected_subagents = ?, subagents_done = 0 WHERE id = ?')
    .bind(expected, runId)
    .run();
}

export interface ChildAnswer {
  task: string | null;
  final_answer: string | null;
}

export async function listChildAnswers(env: Env, parentRunId: string): Promise<ChildAnswer[]> {
  const res = await env.DB.prepare(
    'SELECT task, final_answer FROM runs WHERE parent_run_id = ? ORDER BY id ASC'
  )
    .bind(parentRunId)
    .all();
  return res.results as unknown as ChildAnswer[];
}

/**
 * Atomically increments the fan-in counter and returns true only to the
 * sub-agent that completes the batch (guard against double-fire).
 */
export async function incrementSubagentsDone(env: Env, parentRunId: string): Promise<boolean> {
  const res = await env.DB.prepare(
    `UPDATE runs
     SET subagents_done = subagents_done + 1
     WHERE id = ? AND subagents_done < expected_subagents
     RETURNING subagents_done, expected_subagents`
  )
    .bind(parentRunId)
    .first();
  if (!res) return false;
  const done = res.subagents_done as number;
  const expected = res.expected_subagents as number;
  return done >= expected;
}

export async function listDailyCosts(
  env: Env
): Promise<Array<{ day: string; cost_usd: number; tokens: number; runs: number }>> {
  const res = await env.DB.prepare(
    `SELECT
       strftime('%Y-%m-%d', started_at / 1000, 'unixepoch') AS day,
       ROUND(SUM(total_cost_usd), 6) AS cost_usd,
       SUM(total_tokens) AS tokens,
       COUNT(*) AS runs
     FROM runs
     GROUP BY day
     ORDER BY day DESC
     LIMIT 60`
  ).all();
  return res.results as Array<{ day: string; cost_usd: number; tokens: number; runs: number }>;
}

export async function getRunIdByIdempotencyKey(env: Env, key: string): Promise<string | null> {
  const row = await env.DB.prepare('SELECT run_id FROM idempotency_keys WHERE key = ?')
    .bind(key)
    .first<{ run_id: string }>();
  return row?.run_id ?? null;
}

/**
 * Atomically reserves an idempotency key → runId mapping. Returns true only if
 * this call won the race; false if the key was already present.
 */
export async function reserveIdempotencyKey(
  env: Env,
  key: string,
  runId: string
): Promise<boolean> {
  const res = await env.DB.prepare(
    `INSERT INTO idempotency_keys (key, run_id, created_at)
     VALUES (?, ?, ?)
     ON CONFLICT (key) DO NOTHING`
  )
    .bind(key, runId, Date.now())
    .run();
  return res.meta.changes > 0;
}

export async function releaseIdempotencyKey(env: Env, key: string): Promise<void> {
  await env.DB.prepare('DELETE FROM idempotency_keys WHERE key = ?').bind(key).run();
}
