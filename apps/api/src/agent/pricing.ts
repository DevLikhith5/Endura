/**
 * Cost accounting. Prices are per 1,000,000 tokens (USD).
 * Keep this centralized so cost/token math is auditable in one place.
 */
export interface Price {
  inputPerM: number;
  outputPerM: number;
}

export const PRICING: Record<string, Price> = {
  'claude-3-5-sonnet-latest': { inputPerM: 3, outputPerM: 15 },
  'claude-3-5-haiku-latest': { inputPerM: 0.8, outputPerM: 4 },
  'claude-3-7-sonnet-latest': { inputPerM: 3, outputPerM: 15 },
  'claude-sonnet-4-5': { inputPerM: 3, outputPerM: 15 },
  'gpt-4o': { inputPerM: 2.5, outputPerM: 10 },
  'gpt-4o-mini': { inputPerM: 0.15, outputPerM: 0.6 },
  'gpt-4.1-mini': { inputPerM: 0.4, outputPerM: 1.6 },
};

export function computeCostUsd(model: string, inputTokens: number, outputTokens: number): number {
  const price = PRICING[model];
  if (!price) return 0;
  return (inputTokens * price.inputPerM + outputTokens * price.outputPerM) / 1_000_000;
}
