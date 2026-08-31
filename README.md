# Endura — Durable AI Agent Runtime

A production-grade backend for running **multi-step AI agent tasks** with durable
execution, a human-approval gate, multi-agent fan-out, and a real-time
observability dashboard. Built entirely on Cloudflare's serverless primitives.

> If a step crashes, times out, or the process restarts, the run **resumes from the
> last completed step** — it never re-runs completed work. Waiting on a human or a
> sub-agent costs nothing (the workflow hibernates).

## Stack

| Concern      | Technology                                                                |
| ------------ | ------------------------------------------------------------------------- |
| Runtime      | Cloudflare Workers + **Workflows** (durable, checkpointed step execution) |
| Coordination | **Durable Objects** (hibernation WebSockets for live trace)               |
| Fan-out      | **Cloudflare Queues**                                                     |
| Persistence  | **D1** (SQLite at the edge)                                               |
| HTTP         | **Hono** (routing, validation, security headers, CORS)                    |
| LLM          | Anthropic and/or OpenAI, behind a pluggable adapter                       |
| Dashboard    | React + Vite + Tailwind, deployed as Workers Static Assets                |
| Tooling      | TypeScript strict, ESLint, Prettier, GitHub Actions CI                    |

## Architecture

```mermaid
flowchart TD
    HTTP[HTTP request] --> API[Hono Worker /api/runs]
    API --> WF[AgentRunWorkflow<br/>checkpointed steps]
    WF -->|step.do| S1[plan]
    WF -->|step.do| S2[llm_call]
    WF -->|step.do| S3[tool_call]
    WF -->|waitForEvent| S4[approval]
    WF -->|step.do| S5[finish]
    S4 --> HITL[POST /api/approvals/:runId]
    HITL -->|sendEvent| S4
    WF -->|decompose| Q[Cloudflare Queue]
    Q --> C1[Child Workflow 1]
    Q --> C2[Child Workflow 2]
    C1 & C2 -->|fan-in counter| WF
    WF --> DB[(D1: runs, steps, approvals)]
    WF -->|emitLive| DO[LiveRunDO<br/>WebSocket broadcast]
    DO --> UI[Dashboard: live timeline]
    DB --> UI
```

The core idea is **checkpointed steps**: `step.do(name, fn)` persists the result
before moving on. On failure, Workflows replays deterministically from the last
successful checkpoint. Steps suspend at zero cost via `step.waitForEvent()` until a
matching event arrives.

## Repo layout

```
apps/api        Hono Worker + Workflows + Queue + Durable Object + D1
apps/web        React + Vite + Tailwind dashboard (Workers Static Assets)
packages/shared Zod schemas, API contracts, shared types
```

## Prerequisites

- Node 20+
- A Cloudflare account
- An Anthropic and/or OpenAI API key

## Setup

```bash
# 1. Install
npm install

# 2. Configure the API secrets
cp apps/api/.dev.vars.example apps/api/.dev.vars
#   → fill in ANTHROPIC_API_KEY (or OPENAI_API_KEY) and APPROVAL_TOKEN

# 3. Create the D1 database and capture its id
cd apps/api
npx wrangler d1 create endura
#   → copy the database_id into wrangler.jsonc ("database_id")

# 4. Apply the schema
npx wrangler d1 migrations apply endura --local   # for local dev
#   (use --remote after first deploy)

# 5. Run locally (two terminals)
cd apps/api && npm run dev        # → http://localhost:8787
cd apps/web && npm run dev        # → http://localhost:5173 (proxies /api)
```

### Environment variables

| Variable            | Where        | Default                    | Purpose                          |
| ------------------- | ------------ | -------------------------- | -------------------------------- |
| `LLM_PROVIDER`      | wrangler var | `anthropic`                | `anthropic` or `openai`          |
| `ANTHROPIC_MODEL`   | wrangler var | `claude-3-5-sonnet-latest` | Anthropic model                  |
| `OPENAI_MODEL`      | wrangler var | `gpt-4o-mini`              | OpenAI model                     |
| `MAX_ITERATIONS`    | wrangler var | `12`                       | Agent loop cap                   |
| `RUN_BUDGET_USD`    | wrangler var | `2.0`                      | Per-run cost cap                 |
| `LLM_TIMEOUT_MS`    | wrangler var | `60000`                    | LLM request timeout              |
| `CORS_ORIGIN`       | wrangler var | `http://localhost:5173`    | Comma-separated allowed origins  |
| `ANTHROPIC_API_KEY` | secret       | —                          | Anthropic key                    |
| `OPENAI_API_KEY`    | secret       | —                          | OpenAI key                       |
| `APPROVAL_TOKEN`    | secret       | —                          | Guard for approval endpoints     |
| `VITE_API_URL`      | web build    | empty                      | Deployed API Worker URL for prod |

## Deploy

```bash
# Secrets (one time)
cd apps/api
npx wrangler secret put ANTHROPIC_API_KEY
npx wrangler secret put APPROVAL_TOKEN
npx wrangler d1 migrations apply endura --remote

# Deploy the API worker
npm run deploy

# Deploy the dashboard (set VITE_API_URL to the api worker URL)
cd ../web
VITE_API_URL=https://endura-api.<subdomain>.workers.dev npm run deploy
```

CI (`.github/workflows/ci.yml`) runs lint + typecheck + dashboard build + worker
bundle verification on every push, and deploys both workers on merge to `main`.
Required repo secrets: `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, and var
`VITE_API_URL`.

## API

| Method | Path                    | Description                          |
| ------ | ----------------------- | ------------------------------------ |
| `GET`  | `/healthz`              | Liveness                             |
| `GET`  | `/readyz`               | Readiness (pings D1)                 |
| `POST` | `/api/runs`             | Start a run `{ task }` → `{ runId }` |
| `GET`  | `/api/runs?status=`     | List runs                            |
| `GET`  | `/api/runs/:id`         | Run + step trace                     |
| `GET`  | `/api/runs/:id/steps`   | Steps only                           |
| `POST` | `/api/approvals/:runId` | Resolve approval (token-guarded)     |
| `GET`  | `/api/costs/daily`      | Daily cost/token aggregates          |
| `GET`  | `/api/live/:runId`      | WebSocket live trace (upgrade)       |

All responses use `{ ok: true, data }` / `{ ok: false, error: { code, message, issues? }, requestId }`.

`POST /api/runs` is idempotent: pass an `Idempotency-Key` header and a
retried request returns the same `runId` instead of creating a duplicate run.

## The durability demo (the thing that lands the interview)

1. Start a run from the dashboard.
2. Let it reach the **approval gate** (`waiting_approval`).
3. `cd apps/api && npx wrangler deploy` a new version **while it is waiting**.
4. Approve (or reject) from the dashboard.
5. The run resumes from the exact checkpoint and finishes — proof of
   suspend/resume across deploys, at zero cost while waiting.

Also try: a tool that fails once (retries without re-running earlier steps — watch
the `retry ×N` badge on that step in the trace).

## Design notes (why it's production-worthy)

- **Idempotent step logging** — D1 writes are `ON CONFLICT` upserts keyed by
  `(run_id, step_index)`, safe across Worker retries and workflow replays.
- **Cost caps** — `RUN_BUDGET_USD` short-circuits runaway loops.
- **Structured validation** — shared Zod schemas (`packages/shared`) type the API
  contract end-to-end (Worker ↔ dashboard).
- **Rate limiting** — native Workers `ratelimits` bindings (zero added latency) on
  run creation and approvals.
- **Auth on approvals** — a shared secret guards the only state-changing admin route.
- **Live view is best-effort** — `emitLive` never throws into a durable step;
  D1 remains the source of truth, the Durable Object is pure transport.
- **Hibernation** — the `LiveRunDO` and workflow instances are free while idle.

## Roadmap

- [ ] Vitest workflow/loop tests (`@cloudflare/vitest-pool-workers`)
- [ ] LLM token/cost charting beyond the daily table
- [ ] AuthN for multi-user access
