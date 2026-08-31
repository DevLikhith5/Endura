import type { RunRecord, StepRecord, RunStatus, LiveEvent } from '@endura/shared';

export const API_BASE = ((import.meta.env.VITE_API_URL as string | undefined) ?? '').replace(
  /\/$/,
  ''
);

export async function apiGet<T>(path: string): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`);
  const json = (await res.json()) as { ok: boolean; data?: T; error?: { message?: string } };
  if (!res.ok || !json.ok) throw new Error(json.error?.message ?? 'Request failed');
  return json.data as T;
}

export async function apiPost<T>(
  path: string,
  body?: unknown,
  headers?: Record<string, string>
): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const json = (await res.json()) as { ok: boolean; data?: T; error?: { message?: string } };
  if (!res.ok || !json.ok) throw new Error(json.error?.message ?? 'Request failed');
  return json.data as T;
}

export interface RunDetail {
  run: RunRecord;
  steps: StepRecord[];
  subagents: RunRecord[];
}

export async function listRuns(status?: RunStatus): Promise<RunRecord[]> {
  const q = status ? `?status=${encodeURIComponent(status)}` : '';
  const data = await apiGet<{ runs: RunRecord[] }>(`/api/runs${q}`);
  return data.runs;
}

export async function getRunDetail(runId: string): Promise<RunDetail> {
  return apiGet<RunDetail>(`/api/runs/${runId}`);
}

export async function createRun(task: string): Promise<{ runId: string }> {
  return apiPost<{ runId: string }>('/api/runs', { task });
}

export async function resolveApproval(
  runId: string,
  resolution: 'approved' | 'rejected'
): Promise<{ runId: string }> {
  const token =
    sessionStorage.getItem('endura.approvalToken') ??
    (import.meta.env.VITE_APPROVAL_TOKEN as string | undefined) ??
    '';
  return apiPost<{ runId: string }>(
    `/api/approvals/${runId}`,
    { resolution },
    {
      'x-approval-token': token,
    }
  );
}

export function liveUrl(runId: string): string {
  const base = API_BASE || window.location.origin;
  const url = new URL(base);
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  url.pathname = `/api/live/${runId}`;
  url.search = '';
  return url.toString();
}

export { type LiveEvent };
