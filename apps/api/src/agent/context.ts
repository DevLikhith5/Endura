import type { Plan, JsonValue } from '@endura/shared';

export interface ContextEntry {
  role: 'system' | 'assistant' | 'tool';
  content: string;
}

export interface AgentContext {
  task: string;
  /** Compacted long-term findings, produced by LLM compaction. */
  notes: string;
  /** Recent working window (verbatim). */
  entries: ContextEntry[];
  iteration: number;
}

export interface ToolResult {
  ok: boolean;
  tool?: string;
  output?: JsonValue;
  error?: string;
}

/** Rough token budget before we compact (targets the LLM rate limits, not just window). */
export const CONTEXT_TOKEN_BUDGET = 4_000;

/** Number of most-recent entries to keep verbatim during compaction. */
export const CONTEXT_RECENT_ENTRIES = 6;

export function buildInitialContext(task: string): AgentContext {
  return {
    task,
    notes: '',
    entries: [{ role: 'system', content: `Task: ${task}` }],
    iteration: 0,
  };
}

export function appendToContext(
  ctx: AgentContext,
  plan: Plan,
  toolResult: ToolResult
): AgentContext {
  const entries = [
    ...ctx.entries,
    {
      role: 'assistant' as const,
      content: `Plan: ${plan.next_action}${plan.tool ? ` using ${plan.tool}` : ''}. Reason: ${plan.reason}`,
    },
    {
      role: 'tool' as const,
      content: toolResult.ok
        ? `Tool result: ${JSON.stringify(toolResult.output)}`
        : `Tool error: ${toolResult.error ?? 'unknown error'}`,
    },
  ];
  return { ...ctx, entries, iteration: ctx.iteration + 1 };
}

export function estimateTokens(ctx: AgentContext): number {
  const text = [ctx.task, ctx.notes, ...ctx.entries.map((e) => e.content)].join('\n');
  return Math.ceil(text.length / 4);
}

export interface CompactSplit {
  /** Entries that stay verbatim in the working window. */
  toKeep: ContextEntry[];
  /** Entries (and prior notes) to fold into the compaction summary. */
  toCompact: Array<{ role: 'assistant' | 'user'; content: string }>;
}

export function splitForCompaction(ctx: AgentContext): CompactSplit {
  const toKeep = ctx.entries.slice(-CONTEXT_RECENT_ENTRIES);
  const old = ctx.entries.slice(0, -CONTEXT_RECENT_ENTRIES);
  const toCompact: Array<{ role: 'assistant' | 'user'; content: string }> = [];
  if (ctx.notes.trim()) {
    toCompact.push({ role: 'user', content: `Previous findings:\n${ctx.notes}` });
  }
  for (const e of old) {
    toCompact.push({ role: e.role === 'assistant' ? 'assistant' : 'user', content: e.content });
  }
  return { toKeep, toCompact };
}

export function toMessages(ctx: AgentContext): Array<{ role: string; content: string }> {
  const msgs: Array<{ role: string; content: string }> = [];
  if (ctx.notes.trim()) {
    msgs.push({ role: 'user', content: `Key findings and progress so far:\n${ctx.notes}` });
  }
  for (const e of ctx.entries) {
    msgs.push({ role: e.role === 'assistant' ? 'assistant' : 'user', content: e.content });
  }
  return msgs;
}
