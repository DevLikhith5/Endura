import { apiGet } from './api';

export interface DailyCost {
  day: string;
  cost_usd: number;
  tokens: number;
  runs: number;
}

export async function fetchDailyCosts(): Promise<DailyCost[]> {
  const data = await apiGet<{ daily: DailyCost[] }>('/api/costs/daily');
  return data.daily;
}
