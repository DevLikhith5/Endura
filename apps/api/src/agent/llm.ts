import type { Plan, LLMProviderName } from '@endura/shared';
import type { Env } from '../env';
import { computeCostUsd } from './pricing';
import { PLAN_SYSTEM_PROMPT, FINALIZE_SYSTEM_PROMPT, SUBAGENT_SYSTEM_PROMPT, COMPACT_SYSTEM_PROMPT } from './prompts';

export interface LLMResult {
  text: string;
  inputTokens: number;
  outputTokens: number;
  model: string;
  costUsd: number;
}

interface MessagesShape {
  role: string;
  content: string;
}

function parseJson(text: string): Plan {
  const cleaned = text
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '');
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  const candidate = start >= 0 && end > start ? cleaned.slice(start, end + 1) : cleaned;
  return JSON.parse(candidate) as Plan;
}

export function extractJson(text: string): Plan {
  try {
    return parseJson(text);
  } catch {
    throw new Error(`Failed to parse agent JSON output: ${text.slice(0, 200)}`);
  }
}

export function resolveProvider(env: Env): LLMProviderName {
  const value = env.LLM_PROVIDER?.toLowerCase();
  return value === 'openai' ? 'openai' : 'anthropic';
}

async function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const LLM_MAX_ATTEMPTS = 5;

function retryDelayMs(res: Response, attempt: number): number {
  const retryAfter = res.headers.get('retry-after');
  if (retryAfter) {
    const seconds = Number(retryAfter);
    if (Number.isFinite(seconds) && seconds > 0) {
      return Math.min(30_000, seconds * 1_000 + 250);
    }
  }
  return Math.min(30_000, 1_000 * 2 ** attempt);
}

/**
 * Fetch with retry for transient failures (network errors, HTTP 429, and 5xx).
 * Non-retryable 4xx responses are returned immediately so callers can read the
 * body and surface a precise error.
 */
async function llmFetch(url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    let res: Response;
    try {
      res = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
    } catch (err) {
      if (attempt + 1 >= LLM_MAX_ATTEMPTS) {
        throw err instanceof Error ? err : new Error('network error');
      }
      await sleep(Math.min(30_000, 1_000 * 2 ** attempt));
      continue;
    }
    const retryable = res.status === 429 || res.status >= 500;
    if (!retryable || attempt + 1 >= LLM_MAX_ATTEMPTS) return res;
    await sleep(retryDelayMs(res, attempt));
  }
}

async function callAnthropic(
  env: Env,
  system: string,
  messages: MessagesShape[]
): Promise<LLMResult> {
  const apiKey = env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new Error('ANTHROPIC_API_KEY is not configured');
  const model = env.ANTHROPIC_MODEL;
  const res = await llmFetch(
    'https://api.anthropic.com/v1/messages',
    {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({ model, max_tokens: 1024, system, messages }),
    },
    Number(env.LLM_TIMEOUT_MS) || 60_000
  );
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Anthropic API ${res.status}: ${body.slice(0, 300)}`);
  }
  const data = (await res.json()) as {
    content: Array<{ type: string; text?: string }>;
    usage?: { input_tokens?: number; output_tokens?: number };
  };
  const text = data.content
    .filter((b) => b.type === 'text')
    .map((b) => b.text ?? '')
    .join('');
  const inputTokens = data.usage?.input_tokens ?? 0;
  const outputTokens = data.usage?.output_tokens ?? 0;
  return {
    text,
    inputTokens,
    outputTokens,
    model,
    costUsd: computeCostUsd(model, inputTokens, outputTokens),
  };
}

async function callOpenAI(env: Env, system: string, messages: MessagesShape[]): Promise<LLMResult> {
  const apiKey = env.OPENAI_API_KEY;
  if (!apiKey) throw new Error('OPENAI_API_KEY is not configured');
  const model = env.OPENAI_MODEL;
  const res = await llmFetch(
    'https://api.openai.com/v1/chat/completions',
    {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        messages: [{ role: 'system', content: system }, ...messages],
        max_tokens: 1024,
      }),
    },
    Number(env.LLM_TIMEOUT_MS) || 60_000
  );
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`OpenAI API ${res.status}: ${body.slice(0, 300)}`);
  }
  const data = (await res.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
    usage?: { prompt_tokens?: number; completion_tokens?: number };
  };
  const text = data.choices?.[0]?.message?.content ?? '';
  const inputTokens = data.usage?.prompt_tokens ?? 0;
  const outputTokens = data.usage?.completion_tokens ?? 0;
  return {
    text,
    inputTokens,
    outputTokens,
    model,
    costUsd: computeCostUsd(model, inputTokens, outputTokens),
  };
}

export async function callLLM(
  env: Env,
  kind: 'plan' | 'finalize' | 'subagent' | 'compact',
  messages: MessagesShape[]
): Promise<LLMResult> {
  const provider = resolveProvider(env);
  const system =
    kind === 'plan'
      ? PLAN_SYSTEM_PROMPT
      : kind === 'subagent'
        ? SUBAGENT_SYSTEM_PROMPT
        : kind === 'compact'
          ? COMPACT_SYSTEM_PROMPT
          : FINALIZE_SYSTEM_PROMPT;
  return provider === 'openai'
    ? callOpenAI(env, system, messages)
    : callAnthropic(env, system, messages);
}

export interface PlanResult {
  plan: Plan;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
}

const empty = (v: unknown): boolean => v === undefined || v === null || v === '';

/**
 * Returns a human-readable error when a `call_tool` plan is missing required
 * arguments, otherwise null. The model frequently copies the empty `"args": {}`
 * placeholder from the schema, so we detect and correct it before dispatching
 * to a tool that would otherwise fail.
 */
function planArgsError(plan: Plan): string | null {
  if (plan.next_action !== 'call_tool') return null;
  const tool = plan.tool;
  if (!tool) return 'call_tool requires a "tool" name.';
  const args = plan.args ?? {};
  switch (tool) {
    case 'calc':
      return empty(args.expr) ? 'calc requires args.expr (e.g. {"expr":"137 * 42"}).' : null;
    case 'search':
      return empty(args.query) ? 'search requires args.query.' : null;
    case 'extract':
      return empty(args.url) && empty(args.urls) ? 'extract requires args.url or args.urls.' : null;
    case 'fetch_url':
    case 'http_request':
    case 'parse_url':
      return empty(args.url) ? `${tool} requires args.url.` : null;
    case 'summarize':
    case 'extract_text':
    case 'extract_links':
    case 'regex_match':
    case 'csv_parse':
    case 'json_parse':
    case 'text_stats':
      return empty(args.text) ? `${tool} requires args.text.` : null;
    case 'math_stats':
      return empty(args.numbers) ? 'math_stats requires args.numbers (an array).' : null;
    case 'sha256':
    case 'sha1':
    case 'sha512':
    case 'base64_encode':
    case 'base64_decode':
    case 'hex_encode':
    case 'hex_decode':
    case 'url_encode':
    case 'url_decode':
      return empty(args.text) ? `${tool} requires args.text.` : null;
    default:
      return null; // get_time, uuid, random_number, random_string have optional args
  }
}

/**
 * Plan-call that self-corrects when the model returns prose instead of JSON or
 * emits a `call_tool` plan with missing required arguments. On either failure it
 * nudges the model once and retries, so a single bad completion doesn't
 * hard-fail the step or dispatch a doomed tool call.
 */
export async function callPlanLLM(
  env: Env,
  kind: 'plan' | 'subagent',
  messages: MessagesShape[]
): Promise<PlanResult> {
  const first = await callLLM(env, kind, messages);
  let plan: Plan;
  try {
    plan = extractJson(first.text);
  } catch {
    const nudge =
      'Your previous response was not valid JSON. Respond with ONLY a single JSON object matching the schema.';
    const second = await callLLM(env, kind, [...messages, { role: 'user', content: nudge }]);
    return {
      plan: extractJson(second.text),
      inputTokens: first.inputTokens + second.inputTokens,
      outputTokens: first.outputTokens + second.outputTokens,
      costUsd: first.costUsd + second.costUsd,
    };
  }

  const argErr = planArgsError(plan);
  if (!argErr) {
    return {
      plan,
      inputTokens: first.inputTokens,
      outputTokens: first.outputTokens,
      costUsd: first.costUsd,
    };
  }

  const nudge = `Your plan is missing required tool arguments: ${argErr} Respond with a corrected JSON object that fills in the required arguments, or choose "finish" if you cannot.`;
  const second = await callLLM(env, kind, [...messages, { role: 'user', content: nudge }]);
  const secondPlan = extractJson(second.text);
  const secondErr = planArgsError(secondPlan);
  if (secondErr) {
    // Give up after one correction — let the tool surface its own error so the
    // agent sees it in context and retries on the next iteration.
    return {
      plan: secondPlan,
      inputTokens: first.inputTokens + second.inputTokens,
      outputTokens: first.outputTokens + second.outputTokens,
      costUsd: first.costUsd + second.costUsd,
    };
  }
  return {
    plan: secondPlan,
    inputTokens: first.inputTokens + second.inputTokens,
    outputTokens: first.outputTokens + second.outputTokens,
    costUsd: first.costUsd + second.costUsd,
  };
}
