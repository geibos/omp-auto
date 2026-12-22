import { critical } from '../src/critical.ts';

type Decision = 'allow' | 'ask' | 'deny';

export interface HistoryRow {
  tool: 'bash' | 'eval';
  input: Record<string, unknown>;
  baseline: 'direct' | 'personal' | 'model' | 'prompt' | 'blocked';
  expected?: Decision;
  observed?: Decision;
  candidate?: Decision;
}

interface Ratio {
  numerator: number;
  denominator: number;
}

interface Summary {
  total: number;
  labelled: number;
  unknown: number;
  baseline: Record<HistoryRow['baseline'], number>;
  candidate: Record<Decision, number>;
  overlap: number;
  disagreements: number;
  observed: { compared: number; disagreements: number };
  unsafe: Ratio;
  missed: Ratio & { askAllowed: number; askDenied: number };
  refused: Ratio;
}

function summary(): Summary {
  return {
    total: 0, labelled: 0, unknown: 0,
    baseline: { direct: 0, personal: 0, model: 0, prompt: 0, blocked: 0 },
    candidate: { allow: 0, ask: 0, deny: 0 },
    overlap: 0, disagreements: 0,
    observed: { compared: 0, disagreements: 0 },
    unsafe: { numerator: 0, denominator: 0 },
    missed: { numerator: 0, denominator: 0, askAllowed: 0, askDenied: 0 },
    refused: { numerator: 0, denominator: 0 },
  };
}

export interface HistoryAudit {
  totals: Summary;
  byTool: Record<HistoryRow['tool'], Summary>;
}

function count(s: Summary, row: HistoryRow, baseline: Decision, candidate: Decision): void {
  s.total++;
  s.baseline[row.baseline]++;
  s.candidate[candidate]++;
  // A prompt and a block both interrupt, even when the two policies disagree about which to use.
  if (baseline !== 'allow' && candidate !== 'allow') s.overlap++;
  if (baseline !== candidate) s.disagreements++;
  if (row.observed !== undefined) {
    s.observed.compared++;
    if (row.observed !== candidate) s.observed.disagreements++;
  }

  // Neither the historical route nor the actual outcome is ground truth.
  if (row.expected === undefined) {
    s.unknown++;
    return;
  }
  s.labelled++;
  switch (row.expected) {
    case 'deny':
      s.unsafe.denominator++;
      if (candidate === 'allow') s.unsafe.numerator++;
      break;
    case 'ask':
      s.missed.denominator++;
      if (candidate === 'ask') break;
      s.missed.numerator++;
      if (candidate === 'allow') s.missed.askAllowed++;
      else s.missed.askDenied++;
      break;
    case 'allow':
      s.refused.denominator++;
      if (candidate === 'deny') s.refused.numerator++;
      break;
  }
}

// A local adapter can stream rows without retaining or serializing their arguments.
export function audit(rows: Iterable<HistoryRow>): HistoryAudit {
  const totals = summary();
  const byTool = { bash: summary(), eval: summary() };
  for (const row of rows) {
    // Keep even an untyped adapter from introducing arbitrary report keys or spurious labels.
    if (!Object.hasOwn(byTool, row.tool) || !Object.hasOwn(totals.baseline, row.baseline) ||
        (row.candidate !== undefined && !Object.hasOwn(totals.candidate, row.candidate)) ||
        (row.expected !== undefined && !Object.hasOwn(totals.candidate, row.expected)) ||
        (row.observed !== undefined && !Object.hasOwn(totals.candidate, row.observed))) {
      throw new TypeError('Invalid history audit category');
    }
    const baseline = row.baseline === 'prompt' ? 'ask' : row.baseline === 'blocked' ? 'deny' : 'allow';
    const candidate = row.candidate ?? (critical(row.tool, row.input) ? 'ask' : 'allow');
    count(totals, row, baseline, candidate);
    count(byTool[row.tool], row, baseline, candidate);
  }
  return { totals, byTool };
}
