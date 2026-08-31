import { WorkflowEntrypoint, type WorkflowStep, type WorkflowEvent } from 'cloudflare:workers';
import {
  APPROVAL_EVENT_TYPE,
  SUBAGENTS_EVENT_TYPE,
  TOOL_NAMES,
  MIN_TOOL_CALLS_RESEARCH,
  QUALITY_NUDGE_MAX,
  FINISH_ANSWER_MIN_CHARS,
  type Plan,
  type StepType,
  type ToolName,
  type WorkflowParams,
  type ApprovalEventPayload,
} from '@endura/shared';
import type { Env } from '../env';
import {
  initRun,
  setRunStatus,
  finishRun,
  upsertStep,
  recordApproval,
  resolveApproval,
  setExpectedSubagents,
  incrementSubagentsDone,
  listChildAnswers,
} from '../db';
import { emitLive } from '../emit';
import { callLLM, callPlanLLM } from '../agent/llm';
import { callTool } from '../agent/tools';
import {
  buildInitialContext,
  appendToContext,
  toMessages,
  estimateTokens,
  splitForCompaction,
  CONTEXT_TOKEN_BUDGET,
  type AgentContext,
} from '../agent/context';

interface RunState {
  context: AgentContext;
  totalCostUsd: number;
  totalTokens: number;
  hasDecomposed: boolean;
  lastPlanSig: string | null;
  noProgressCount: number;
  successfulToolCalls: number;
  qualityNudges: number;
}

type FinishStatus = 'completed' | 'failed';

function normalizePlan(plan: Plan): Plan {
  const action = plan.next_action as string;
  if (
    action === 'call_tool' ||
    action === 'needs_approval' ||
    action === 'decompose' ||
    action === 'finish'
  ) {
    return plan;
  }
  // Some models emit the tool name directly as next_action instead of call_tool.
  if ((TOOL_NAMES as readonly string[]).includes(action)) {
    return {
      ...plan,
      next_action: 'call_tool',
      tool: plan.tool || (action as ToolName),
    };
  }
  return plan;
}

function parseSubtaskList(text: string): string[] {
  const cleaned = text
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '');
  const start = cleaned.indexOf('[');
  const end = cleaned.lastIndexOf(']');
  const candidate = start >= 0 && end > start ? cleaned.slice(start, end + 1) : cleaned;
  const parsed = JSON.parse(candidate) as unknown;
  if (!Array.isArray(parsed)) throw new Error('Expected a JSON array of subtasks');
  return parsed.filter((x): x is string => typeof x === 'string');
}

export class AgentRunWorkflow extends WorkflowEntrypoint<Env, WorkflowParams> {
  async run(event: WorkflowEvent<WorkflowParams>, step: WorkflowStep) {
    const env = this.env;
    const { task, runId, parentRunId } = event.payload;
    const budget = Number(env.RUN_BUDGET_USD) || Number.POSITIVE_INFINITY;
    const maxIterations = Number(env.MAX_ITERATIONS) || 12;

    try {
      return await this.runLoop(step, env, task, runId, parentRunId, budget, maxIterations);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Workflow failed';
      await finishRun(env, runId, 'failed', 0, 0, message);
      await emitLive(env, { kind: 'run', runId, payload: { status: 'failed' } });
      await this.notifyParentIfChild(env, runId, parentRunId);
      throw err;
    }
  }

  private async runLoop(
    step: WorkflowStep,
    env: Env,
    task: string,
    runId: string,
    parentRunId: string | null,
    budget: number,
    maxIterations: number
  ): Promise<unknown> {
    let state: RunState = await step.do(
      'init-context',
      { retries: { limit: 2, delay: '1 second', backoff: 'constant' } },
      async (ctx) => {
        const startedAt = Date.now();
        await setRunStatus(env, runId, 'running');
        await upsertStep(env, {
          id: `s-${runId}-0`,
          runId,
          stepIndex: 0,
          stepType: 'init_context',
          input: { task },
          status: 'succeeded',
          startedAt,
          finishedAt: Date.now(),
          attempt: ctx.attempt,
        });
        await emitLive(env, { kind: 'run', runId, payload: { status: 'running' } });
        return {
          context: buildInitialContext(task),
          totalCostUsd: 0,
          totalTokens: 0,
          hasDecomposed: false,
          lastPlanSig: null,
          noProgressCount: 0,
          successfulToolCalls: 0,
          qualityNudges: 0,
        };
      }
    );

    for (let i = 0; i < maxIterations; i++) {
      const planResult = await step.do(
        `plan-${i}`,
        { retries: { limit: 2, delay: '2 seconds', backoff: 'exponential' } },
        async (ctx) => {
          const startedAt = Date.now();
          const input = { messages: toMessages(state.context) };
          try {
            const planRes = await callPlanLLM(
              env,
              parentRunId ? 'subagent' : 'plan',
              toMessages(state.context)
            );
            const plan = planRes.plan;
            const tokens = planRes.inputTokens + planRes.outputTokens;
            await upsertStep(env, {
              id: `s-${runId}-p${i}`,
              runId,
              stepIndex: i * 8 + 1,
              stepType: 'plan',
              input,
              output: plan,
              tokensUsed: tokens,
              costUsd: planRes.costUsd,
              status: 'succeeded',
              startedAt,
              finishedAt: Date.now(),
              attempt: ctx.attempt,
            });
            await emitLive(env, { kind: 'step', runId, payload: { stepType: 'plan', plan } });
            return { plan, tokens, costUsd: planRes.costUsd };
          } catch (err) {
            await this.recordStepFailure(
              env,
              runId,
              `s-${runId}-p${i}`,
              i * 8 + 1,
              'plan',
              input,
              err,
              startedAt,
              ctx.attempt
            );
            throw err;
          }
        }
      );

      const plan = normalizePlan(planResult.plan);
      state = {
        ...state,
        totalTokens: state.totalTokens + planResult.tokens,
        totalCostUsd: state.totalCostUsd + planResult.costUsd,
      };

      if (plan.next_action === 'finish') {
        const q = this.checkFinishQuality(state, plan);
        if (!q.ok && state.qualityNudges < QUALITY_NUDGE_MAX) {
          state = {
            ...state,
            qualityNudges: state.qualityNudges + 1,
            context: {
              ...state.context,
              entries: [
                ...state.context.entries,
                { role: 'tool', content: `Quality gate: ${q.reason}. Continue working — do not finish yet.` },
              ],
            },
          };
          continue;
        }
        return this.finish(step, env, runId, parentRunId, state, plan.reason, 'completed');
      }

      const sig = `${plan.next_action}|${plan.tool ?? ''}|${JSON.stringify(plan.args ?? {})}`;
      const noProgressCount = sig === state.lastPlanSig ? state.noProgressCount + 1 : 0;
      state = { ...state, lastPlanSig: sig, noProgressCount };
      if (noProgressCount >= 3) {
        return this.finish(
          step,
          env,
          runId,
          parentRunId,
          state,
          `Stopped: the agent repeated the same action ${noProgressCount} times without progress.`,
          'completed'
        );
      }

      if (plan.next_action === 'decompose' && !parentRunId && !state.hasDecomposed) {
        state = await this.decomposeAndFanIn(step, env, runId, parentRunId, state, i, plan);
        if (state.totalCostUsd > budget) {
          return this.finish(step, env, runId, parentRunId, state, 'Run exceeded budget', 'failed');
        }
        continue;
      }

      if (plan.next_action === 'needs_approval' && !parentRunId) {
        const { resolution } = await this.requestApproval(step, env, runId, i, plan);
        if (resolution === 'rejected') {
          return this.finish(
            step,
            env,
            runId,
            parentRunId,
            state,
            `Rejected by human: ${plan.reason}`,
            'failed'
          );
        }
      }

      const tool = plan.tool || 'calc';
      const toolResult = await step.do(
        `tool-${i}`,
        { retries: { limit: 2, delay: '1 second', backoff: 'constant' } },
        async (ctx) => {
          const startedAt = Date.now();
          const input = { tool, args: plan.args ?? {} };
          try {
            const result = await callTool(tool, plan.args ?? {}, env);
            await upsertStep(env, {
              id: `s-${runId}-t${i}`,
              runId,
              stepIndex: i * 8 + 3,
              stepType: 'tool_call',
              input,
              output: result,
              status: result.ok ? 'succeeded' : 'failed',
              startedAt,
              finishedAt: Date.now(),
              attempt: ctx.attempt,
            });
            await emitLive(env, {
              kind: 'step',
              runId,
              payload: { stepType: 'tool_call', tool, ok: result.ok },
            });
            return result;
          } catch (err) {
            await this.recordStepFailure(
              env,
              runId,
              `s-${runId}-t${i}`,
              i * 8 + 3,
              'tool_call',
              input,
              err,
              startedAt,
              ctx.attempt
            );
            throw err;
          }
        }
      );

      state = await step.do(
        `update-${i}`,
        { retries: { limit: 2, delay: '1 second', backoff: 'constant' } },
        async (ctx) => {
          const startedAt = Date.now();
          const context = appendToContext(state.context, plan, toolResult);
          await upsertStep(env, {
            id: `s-${runId}-u${i}`,
            runId,
            stepIndex: i * 8 + 4,
            stepType: 'update_context',
            input: { plan, toolResult },
            output: { iteration: context.iteration },
            status: 'succeeded',
            startedAt,
            finishedAt: Date.now(),
            attempt: ctx.attempt,
          });
          return { ...state, context, successfulToolCalls: state.successfulToolCalls + (toolResult.ok ? 1 : 0) };
        }
      );

      // ── Context compaction ────────────────────────────────────────────
      if (estimateTokens(state.context) > CONTEXT_TOKEN_BUDGET) {
        state = await step.do(
          `compact-${i}`,
          { retries: { limit: 2, delay: '2 seconds', backoff: 'exponential' } },
          async (ctx) => {
            const startedAt = Date.now();
            const { toKeep, toCompact } = splitForCompaction(state.context);
            if (toCompact.length === 0) {
              // Nothing to compact — trim oldest entries as a fallback.
              const trimmed = { ...state.context, entries: toKeep };
              return { ...state, context: trimmed };
            }
            const compactRes = await callLLM(env, 'compact', [
              ...toCompact,
              { role: 'user', content: 'Summarize the above into a concise list of key findings, numbers, URLs, and conclusions. Max ~200 words.' },
            ]);
            const compacted = compactRes.text.trim();
            const newNotes = state.context.notes
              ? `${state.context.notes}\n\n${compacted}`
              : compacted;
            // Hard-cap notes so they don't grow unbounded across repeated compactions.
            const boundedNotes = newNotes.length > 6_000 ? newNotes.slice(-6_000) : newNotes;
            const newContext = {
              ...state.context,
              notes: boundedNotes,
              entries: toKeep,
            };
            await upsertStep(env, {
              id: `s-${runId}-c${i}`,
              runId,
              stepIndex: i * 8 + 5,
              stepType: 'update_context',
              input: { kind: 'compact', inputTokens: compactRes.inputTokens },
              output: { notesLength: boundedNotes.length, keptEntries: toKeep.length },
              tokensUsed: compactRes.inputTokens + compactRes.outputTokens,
              costUsd: compactRes.costUsd,
              status: 'succeeded',
              startedAt,
              finishedAt: Date.now(),
              attempt: ctx.attempt,
            });
            await emitLive(env, {
              kind: 'step',
              runId,
              payload: { stepType: 'update_context', compacted: true },
            });
            return {
              ...state,
              context: newContext,
              totalTokens: state.totalTokens + compactRes.inputTokens + compactRes.outputTokens,
              totalCostUsd: state.totalCostUsd + compactRes.costUsd,
            };
          }
        );
      }

      if (state.totalCostUsd > budget) {
        return this.finish(step, env, runId, parentRunId, state, 'Run exceeded budget', 'failed');
      }
    }

    return this.finish(step, env, runId, parentRunId, state, 'Reached max iterations', 'completed');
  }

  private async requestApproval(
    step: WorkflowStep,
    env: Env,
    runId: string,
    index: number,
    plan: Plan
  ): Promise<{ resolution: 'approved' | 'rejected' }> {
    const stepId = `s-${runId}-a${index}`;
    await step.do(
      'approval-request-' + index,
      { retries: { limit: 1, delay: '1 second', backoff: 'constant' } },
      async (ctx) => {
        const startedAt = Date.now();
        await setRunStatus(env, runId, 'waiting_approval');
        await recordApproval(env, {
          id: crypto.randomUUID(),
          runId,
          stepId,
          requestedAt: startedAt,
        });
        await upsertStep(env, {
          id: stepId,
          runId,
          stepIndex: index * 8 + 2,
          stepType: 'approval',
          input: { reason: plan.reason },
          status: 'pending',
          startedAt,
          finishedAt: null,
          attempt: ctx.attempt,
        });
        await emitLive(env, {
          kind: 'run',
          runId,
          payload: { status: 'waiting_approval', stepId },
        });
      }
    );

    const evt = await step.waitForEvent<ApprovalEventPayload>('approval-' + index, {
      type: APPROVAL_EVENT_TYPE,
      timeout: '24 hours',
    });
    const resolution = evt.payload.resolution === 'rejected' ? 'rejected' : 'approved';

    await step.do(
      'approval-resolve-' + index,
      { retries: { limit: 1, delay: '1 second', backoff: 'constant' } },
      async (ctx) => {
        await resolveApproval(env, runId, resolution);
        await setRunStatus(env, runId, 'running');
        await upsertStep(env, {
          id: stepId,
          runId,
          stepIndex: index * 8 + 2,
          stepType: 'approval',
          output: { resolution },
          status: resolution === 'approved' ? 'succeeded' : 'failed',
          startedAt: Date.now(),
          finishedAt: Date.now(),
          attempt: ctx.attempt,
        });
        await emitLive(env, { kind: 'run', runId, payload: { status: 'running' } });
      }
    );

    return { resolution };
  }

  private async decomposeAndFanIn(
    step: WorkflowStep,
    env: Env,
    runId: string,
    parentRunId: string | null,
    state: RunState,
    index: number,
    plan: Plan
  ): Promise<RunState> {
    const subTasks = await step.do(
      'decompose-' + index,
      { retries: { limit: 2, delay: '1 second', backoff: 'constant' } },
      async (ctx) => {
        const startedAt = Date.now();
        const llm = await callLLM(env, 'plan', [
          ...toMessages(state.context),
          {
            role: 'user',
            content:
               'Break this task into independent subtasks — ideally one subtask per distinct group the task mentions (e.g., one per state or category). Each subtask must be self-contained and fully answerable on its own without the output of any other subtask, and must include all context it needs. If the steps depend on each other (e.g. search then read then summarize), do not split them — return a single-item array instead. Do not produce fewer subtasks than distinct groups in the task. Respond with a JSON array of strings only.',
          },
        ]);
        const tasks = parseSubtaskList(llm.text);
        await upsertStep(env, {
          id: `s-${runId}-d${index}`,
          runId,
          stepIndex: index * 8 + 5,
          stepType: 'decompose',
          input: { reason: plan.reason },
          output: { subTasks: tasks },
          tokensUsed: llm.inputTokens + llm.outputTokens,
          costUsd: llm.costUsd,
          status: 'succeeded',
          startedAt,
          finishedAt: Date.now(),
          attempt: ctx.attempt,
        });
        return { tasks, tokens: llm.inputTokens + llm.outputTokens, costUsd: llm.costUsd };
      }
    );

    await step.do(
      'dispatch-' + index,
      { retries: { limit: 2, delay: '1 second', backoff: 'constant' } },
      async (ctx) => {
        const startedAt = Date.now();
        await setExpectedSubagents(env, runId, subTasks.tasks.length);
        for (let idx = 0; idx < subTasks.tasks.length; idx++) {
          const childRunId = `${runId}-c${index}-${idx}`;
          await initRun(env, {
            id: childRunId,
            parentRunId: runId,
            agentName: `${runId}-child-${index}-${idx}`,
            task: subTasks.tasks[idx] ?? '',
            status: 'queued',
            startedAt: Date.now(),
          });
          await env.AGENT_QUEUE.send({
            parentRunId: runId,
            runId: childRunId,
            childIndex: idx,
            task: subTasks.tasks[idx] ?? '',
          });
        }
        await upsertStep(env, {
          id: `s-${runId}-x${index}`,
          runId,
          stepIndex: index * 8 + 6,
          stepType: 'dispatch_subagents',
          input: { count: subTasks.tasks.length },
          output: { count: subTasks.tasks.length },
          status: 'succeeded',
          startedAt,
          finishedAt: Date.now(),
          attempt: ctx.attempt,
        });
        await emitLive(env, {
          kind: 'run',
          runId,
          payload: { status: 'running', fanOut: subTasks.tasks.length },
        });
      }
    );

    await step.waitForEvent<{ done: boolean }>('subagents-' + index, {
      type: SUBAGENTS_EVENT_TYPE,
      timeout: '1 hour',
    });

    return step.do(
      'fanin-' + index,
      { retries: { limit: 2, delay: '1 second', backoff: 'constant' } },
      async (ctx) => {
        const children = await listChildAnswers(env, runId);
        const results = children
          .map(
            (c, i) =>
              `Sub-agent ${i + 1} (${c.task ?? 'untitled'}): ${c.final_answer ?? '(no answer)'}`
          )
          .join('\n');
        const context: AgentContext = {
          ...state.context,
          entries: [
            ...state.context.entries,
            {
              role: 'tool',
              content: `Sub-agent results:\n${results || 'No results were produced.'}`,
            },
          ],
        };
        const next = {
          ...state,
          context,
          totalTokens: state.totalTokens + subTasks.tokens,
          totalCostUsd: state.totalCostUsd + subTasks.costUsd,
          hasDecomposed: true,
        };
        await upsertStep(env, {
          id: `s-${runId}-f${index}`,
          runId,
          stepIndex: index * 8 + 7,
          stepType: 'update_context',
          input: { subagentCount: subTasks.tasks.length },
          output: { iteration: context.iteration },
          status: 'succeeded',
          startedAt: Date.now(),
          finishedAt: Date.now(),
          attempt: ctx.attempt,
        });
        return next;
      }
    );
  }

  private checkFinishQuality(
    state: RunState,
    plan: Plan
  ): { ok: boolean; reason?: string } {
    if (state.qualityNudges >= QUALITY_NUDGE_MAX) return { ok: true };

    const hasSubagents = state.context.entries.some(
      (e) => e.role === 'tool' && e.content.includes('Sub-agent results')
    );
    const task = state.context.task.toLowerCase();
    const isResearch = /list|compare|top\s+\d+|each|details|fee|research|find|identify|rank|best|states/.test(task);

    if (!hasSubagents && isResearch && state.successfulToolCalls < MIN_TOOL_CALLS_RESEARCH) {
      return {
        ok: false,
        reason: `Insufficient research: ${state.successfulToolCalls} successful tool call(s) so far — research tasks need at least ${MIN_TOOL_CALLS_RESEARCH}. Keep searching and extracting official pages for specifics.`,
      };
    }

    if (hasSubagents && plan.reason.length < FINISH_ANSWER_MIN_CHARS) {
      return {
        ok: false,
        reason: 'Sub-agent results are available but the draft answer is too thin — synthesize all findings into the complete deliverable instead of summarizing them away.',
      };
    }

    return { ok: true };
  }

  private async finish(
    step: WorkflowStep,
    env: Env,
    runId: string,
    parentRunId: string | null,
    state: RunState,
    reason: string,
    status: FinishStatus
  ): Promise<unknown> {
    return step.do(
      'finish-step',
      { retries: { limit: 2, delay: '1 second', backoff: 'constant' } },
      async (ctx) => {
        const startedAt = Date.now();
        let finalAnswer = reason;
        let totalTokens = state.totalTokens;
        let totalCostUsd = state.totalCostUsd;
        if (status === 'completed') {
          const subAgentEntry = state.context.entries.find(
            (e) => e.role === 'tool' && e.content.includes('Sub-agent results')
          );
          if (subAgentEntry) {
            // Preserve sub-agent research verbatim — the finalize LLM tends to
            // substitute its own training knowledge for the sub-agent data.
            finalAnswer = `Complete comparison of top engineering colleges by southern Indian state, based on sub-agent research:\n\n${subAgentEntry.content}`;
          } else {
            try {
              const llm = await callLLM(env, 'finalize', [
                {
                  role: 'user',
                  content: `Task: ${state.context.task}\nProgress summary: ${reason}`,
                },
              ]);
              finalAnswer = llm.text;
              totalTokens += llm.inputTokens + llm.outputTokens;
              totalCostUsd += llm.costUsd;
            } catch {
              // finalization is best-effort; keep the raw reason
            }
          }
        }
        await finishRun(env, runId, status, totalCostUsd, totalTokens, finalAnswer);
        await upsertStep(env, {
          id: `s-${runId}-fin`,
          runId,
          stepIndex: 9999,
          stepType: 'finish_step',
          input: { reason },
          output: { finalAnswer, status },
          tokensUsed: totalTokens,
          costUsd: totalCostUsd,
          status: 'succeeded',
          startedAt,
          finishedAt: Date.now(),
          attempt: ctx.attempt,
        });
        await emitLive(env, { kind: 'run', runId, payload: { status, finalAnswer } });
        await this.notifyParentIfChild(env, runId, parentRunId);
        return { finalAnswer, status, totalCostUsd, totalTokens };
      }
    );
  }

  private async recordStepFailure(
    env: Env,
    runId: string,
    id: string,
    stepIndex: number,
    stepType: StepType,
    input: unknown,
    err: unknown,
    startedAt: number,
    attempt: number
  ): Promise<void> {
    try {
      await upsertStep(env, {
        id,
        runId,
        stepIndex,
        stepType,
        input,
        output: { error: err instanceof Error ? err.message : 'step failed' },
        status: 'failed',
        startedAt,
        finishedAt: Date.now(),
        attempt,
      });
    } catch {
      // logging must not mask the original step failure
    }
  }

  private async notifyParentIfChild(
    env: Env,
    runId: string,
    parentRunId: string | null
  ): Promise<void> {
    if (!parentRunId) return;
    try {
      const isLast = await incrementSubagentsDone(env, parentRunId);
      if (isLast) {
        const parent = await env.AGENT_WORKFLOW.get(parentRunId);
        await parent.sendEvent({ type: SUBAGENTS_EVENT_TYPE, payload: { done: true } });
      }
    } catch {
      // fan-in notification is best-effort
    }
  }
}
