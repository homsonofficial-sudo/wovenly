export const USAGE_KINDS = ["plan", "generate", "edit", "repair"] as const;
export type UsageKind = (typeof USAGE_KINDS)[number];

export interface UsageRow {
  kind: string;
  model: string | null;
  input_tokens: number | null;
  output_tokens: number | null;
  success: boolean;
  created_at: string;
}

export interface UsageSummary {
  total: number;
  succeeded: number;
  failed: number;
  inputTokens: number;
  outputTokens: number;
  byKind: Record<UsageKind, number>;
  models: { model: string; calls: number }[];
}

/** Start of the current calendar month (local time) as ISO string. */
export function monthStartIso(now = new Date()): string {
  return new Date(now.getFullYear(), now.getMonth(), 1).toISOString();
}

export function summarizeUsage(rows: UsageRow[]): UsageSummary {
  const byKind: Record<UsageKind, number> = {
    plan: 0,
    generate: 0,
    edit: 0,
    repair: 0,
  };
  const modelCounts = new Map<string, number>();
  let succeeded = 0;
  let inputTokens = 0;
  let outputTokens = 0;
  for (const row of rows) {
    if ((USAGE_KINDS as readonly string[]).includes(row.kind))
      byKind[row.kind as UsageKind] += 1;
    if (row.success) succeeded += 1;
    inputTokens += row.input_tokens ?? 0;
    outputTokens += row.output_tokens ?? 0;
    if (row.model)
      modelCounts.set(row.model, (modelCounts.get(row.model) ?? 0) + 1);
  }
  return {
    total: rows.length,
    succeeded,
    failed: rows.length - succeeded,
    inputTokens,
    outputTokens,
    byKind,
    models: [...modelCounts.entries()]
      .map(([model, calls]) => ({ model, calls }))
      .sort((a, b) => b.calls - a.calls),
  };
}
