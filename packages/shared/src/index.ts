import { z } from 'zod';

/**
 * Shared schema + type contracts between the Worker API and the dashboard.
 *
 * Envelope contract: every successful API response returns
 * `{ ok: true, data: ... }`, while every error response returns
 * `{ ok: false, error: { code, message, issues? }, requestId }`.
 *
 * Keep in sync with:
 * - route handlers in apps/api (for requests/responses)
 * - fetchers in apps/web (consume the same schemas)
 */

export const MAX_TASK_LENGTH = 10_000;
export const MAX_RUN_NAME_LENGTH = 240;
export const MAX_AGENT_NAME_LENGTH = 64;

/** Minimum successful tool calls a research task must complete before finish is allowed. */
export const MIN_TOOL_CALLS_RESEARCH = 3;
/** Maximum times the quality gate nudges a run before accepting finish anyway (prevents infinite loops). */
export const QUALITY_NUDGE_MAX = 3;
/** Minimum draft answer length (chars) for a parent run that has sub-agent results. */
export const FINISH_ANSWER_MIN_CHARS = 500;

/**
 * Run lifecycle statuses.
 * Mirrors workflow.InstanceStatus states we care about + app-level states.
 */
export const RUN_STATUSES = [
  'queued',
  'running',
  'waiting_approval',
  'paused',
  'completed',
  'failed',
  'terminated',
] as const;

export type RunStatus = (typeof RUN_STATUSES)[number];

/**
 * Durable-agent step types. `plan` is "read step",
 * `llm_call` is "LLM reasoning step", `tool_call` is "tool execution",
 * `approval` is a suspend input event, `finish_step` is finalization.
 */
export const STEP_TYPES = [
  'init_context',
  'plan',
  'llm_call',
  'tool_call',
  'approval',
  'update_context',
  'decompose',
  'dispatch_subagents',
  'finish_step',
] as const;

export type StepType = (typeof STEP_TYPES)[number];

export const STEP_STATUSES = ['pending', 'running', 'succeeded', 'failed', 'retried'] as const;

export type StepStatus = (typeof STEP_STATUSES)[number];

/**
 * LLM provider selection. Anything else requires extending the adapter.
 */
export const LLM_PROVIDERS = ['anthropic', 'openai'] as const;
export type LLMProviderName = (typeof LLM_PROVIDERS)[number];

/**
 * Tool registry keys — this string is stored in the step record so it
 * must stay stable for replay.
 */
export const TOOL_NAMES = [
  'search',
  'calc',
  'fetch_url',
  'http_request',
  'get_time',
  'summarize',
  'extract',
  'extract_text',
  'extract_links',
  'uuid',
  'sha256',
  'sha1',
  'sha512',
  'base64_encode',
  'base64_decode',
  'hex_encode',
  'hex_decode',
  'url_encode',
  'url_decode',
  'json_parse',
  'text_stats',
  'regex_match',
  'csv_parse',
  'math_stats',
  'random_number',
  'random_string',
  'parse_url',
] as const;
export type ToolName = (typeof TOOL_NAMES)[number];

/**
 * Tool arguments/results and LLM payloads are arbitrary JSON whose shape is
 * dynamic and stored serialized in D1. We deliberately keep this loose so the
 * workflow step return values satisfy the runtime's serializable constraints.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type JsonValue = any;

/**
 * The next action the planner decided. Returns from every `plan-*` step.
 * Keep serializable — it will be persisted as part of workflow state.
 */
export interface Plan {
  next_action: 'call_tool' | 'needs_approval' | 'decompose' | 'finish';
  tool?: ToolName;
  args?: Record<string, JsonValue>;
  reason: string;
}

/**
 * Payload delivered into `AGENT_WORKFLOW.create({ params })`.
 */
const WorkflowParamsSchema = z.object({
  task: z.string().min(1).max(MAX_TASK_LENGTH),
  runId: z.string().min(1).max(256),
  parentRunId: z.string().nullable(),
});
export { WorkflowParamsSchema };
export type WorkflowParams = z.infer<typeof WorkflowParamsSchema>;

/**
 * POST /api/runs — body
 */
export const CreateRunRequestSchema = z.object({
  task: z.string().min(1).max(MAX_TASK_LENGTH),
});
export type CreateRunRequest = z.infer<typeof CreateRunRequestSchema>;

const ApprovalResolutionSchema = z.enum(['approved', 'rejected']);
export type ApprovalResolution = z.infer<typeof ApprovalResolutionSchema>;

/**
 * POST /api/approvals/:runId — body
 */
export const ResolveApprovalRequestSchema = z.object({
  resolution: ApprovalResolutionSchema,
});
export type ResolveApprovalRequest = z.infer<typeof ResolveApprovalRequestSchema>;

/**
 * GET /api/runs/:id → lookup response
 */
const RunRecordSchema = z.object({
  id: z.string(),
  parent_run_id: z.string().nullable(),
  agent_name: z.string(),
  task: z.string().nullable(),
  status: z.enum(RUN_STATUSES),
  started_at: z.number(),
  finished_at: z.number().nullable(),
  total_cost_usd: z.number(),
  total_tokens: z.number(),
  expected_subagents: z.number().int().nonnegative(),
  subagents_done: z.number().int().nonnegative(),
  final_answer: z.string().nullable(),
});
export { RunRecordSchema };
export type RunRecord = z.infer<typeof RunRecordSchema>;

const StepRecordSchema = z.object({
  id: z.string(),
  run_id: z.string(),
  step_index: z.number().int().nonnegative(),
  step_type: z.enum(STEP_TYPES),
  input: z.unknown(),
  output: z.unknown(),
  tokens_used: z.number().nullable(),
  cost_usd: z.number().nullable(),
  status: z.enum(STEP_STATUSES),
  started_at: z.number(),
  finished_at: z.number().nullable(),
  attempt: z.number().int().positive(),
});
export { StepRecordSchema };
export type StepRecord = z.infer<typeof StepRecordSchema>;

/**
 * Live WebSocket broadcast payload from DO → dashboard.
 * `payload` carries either `step` (StepRecord) or `run` (RunRecord) depending
 * on `kind`.
 */
export const LiveEventSchema = z.object({
  kind: z.enum(['step', 'run', 'farewell']),
  runId: z.string(),
  payload: z.unknown().optional(),
  seq: z.number().optional(),
  ts: z.number().optional(),
});
export type LiveEvent = z.infer<typeof LiveEventSchema>;

export function resolveApiError(
  code: string,
  message: string,
  issues?: unknown,
  requestId?: string
) {
  return {
    ok: false as const,
    error: { code, message, issues },
    ...(requestId ? { requestId } : {}),
  };
}

export function resolveApiOk<T>(data: T) {
  return {
    ok: true as const,
    data,
  };
}

/**
 * Type-checked payload shape parametrised by the workflow definition.
 * `T` extends the required WorkflowParams schema.
 */
export type Workflow<T extends WorkflowParams = WorkflowParams> = {
  create(opts: {
    id: string;
    params?: T;
    retention?: { successRetentionMs?: number; errorRetentionMs?: number };
  }): Promise<WorkflowInstance>;
  createBatch(batch: T[]): Promise<WorkflowInstance>;
  get(id: string): Promise<WorkflowInstance>;
};

export type WorkflowInstance = {
  id: string;
  status(): Promise<InstanceStatus>;
  pause(): Promise<void>;
  resume(): Promise<void>;
  restart(): Promise<void>;
  terminate(): Promise<void>;
  sendEvent(event: { type: string; payload?: unknown }): Promise<void>;
};

export type InstanceStatus = {
  status:
    | 'queued'
    | 'running'
    | 'waiting'
    | 'waitingForPause'
    | 'paused'
    | 'errored'
    | 'terminated'
    | 'complete'
    | 'unknown';
  error?: { message?: string } | null;
  output?: unknown;
};

export interface ApprovalEventPayload {
  resolution: ApprovalResolution;
}

export const APPROVAL_EVENT_TYPE = 'approval-response' as const;
export const SUBAGENTS_EVENT_TYPE = 'all-subagents-done' as const;
export const LIVE_EVENT_TAG_PREFIX = 'run:' as const;
export const RUN_TAG_PREFIX = 'endura' as const;
export const APPROVAL_HEADER = 'x-approval-token' as const;
export const IDEMPOTENCY_KEY_HEADER = 'idempotency-key' as const;
export const REQUEST_ID_HEADER = 'x-request-id' as const;
export const RATE_LIMIT_ROUTE_RUNS = 'runs-start' as const;
export const RATE_LIMIT_ROUTE_APPROVALS = 'approvals-resolve' as const;
