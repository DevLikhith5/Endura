CREATE TABLE IF NOT EXISTS runs (
  id TEXT PRIMARY KEY,
  parent_run_id TEXT,
  agent_name TEXT NOT NULL,
  status TEXT NOT NULL,
  started_at INTEGER NOT NULL,
  finished_at INTEGER,
  total_cost_usd REAL NOT NULL DEFAULT 0,
  total_tokens INTEGER NOT NULL DEFAULT 0,
  expected_subagents INTEGER NOT NULL DEFAULT 0,
  subagents_done INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_runs_status ON runs (status);
CREATE INDEX IF NOT EXISTS idx_runs_started ON runs (started_at DESC);
CREATE INDEX IF NOT EXISTS idx_runs_parent ON runs (parent_run_id);

CREATE TABLE IF NOT EXISTS steps (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL REFERENCES runs (id),
  step_index INTEGER NOT NULL,
  step_type TEXT NOT NULL,
  input TEXT,
  output TEXT,
  tokens_used INTEGER,
  cost_usd REAL,
  status TEXT NOT NULL,
  started_at INTEGER NOT NULL,
  finished_at INTEGER,
  attempt INTEGER NOT NULL DEFAULT 1,
  UNIQUE (run_id, step_index)
);

CREATE INDEX IF NOT EXISTS idx_steps_run ON steps (run_id, step_index);

CREATE TABLE IF NOT EXISTS approvals (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL REFERENCES runs (id),
  step_id TEXT NOT NULL,
  requested_at INTEGER NOT NULL,
  resolved_at INTEGER,
  resolution TEXT
);

CREATE INDEX IF NOT EXISTS idx_approvals_run ON approvals (run_id);
CREATE INDEX IF NOT EXISTS idx_approvals_pending ON approvals (resolved_at) WHERE resolved_at IS NULL;
