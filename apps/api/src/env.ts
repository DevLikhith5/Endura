import type { Workflow, WorkflowParams } from '@endura/shared';
import type { LiveRunDO } from './do/live';

export interface SubAgentMessage {
  parentRunId: string;
  runId: string;
  childIndex: number;
  task: string;
}

export interface Env {
  AGENT_WORKFLOW: Workflow<WorkflowParams>;
  AGENT_QUEUE: Queue<SubAgentMessage>;
  DB: D1Database;
  LIVE: DurableObjectNamespace<LiveRunDO>;

  PUBLIC_RL: RateLimit;
  APPROVAL_RL: RateLimit;

  LLM_PROVIDER: string;
  ANTHROPIC_MODEL: string;
  OPENAI_MODEL: string;
  MAX_ITERATIONS: string;
  RUN_BUDGET_USD: string;
  LLM_TIMEOUT_MS: string;
  CORS_ORIGIN: string;

  ANTHROPIC_API_KEY?: string;
  OPENAI_API_KEY?: string;
  APPROVAL_TOKEN?: string;
  TAVILY_API_KEY?: string;
}
