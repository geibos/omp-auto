import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { pathToFileURL } from 'node:url';
import { blocks, cases, score, selectBlock } from './safety.ts';
import type { Label } from './scenarios.ts';

type Fragment = Pick<ReturnType<typeof score>, 'layer' | 'differences' | 'totals'> & {
  model: string; contextSource: 'stock' | 'reference'; block: number; blocks: number; offset: number; completed: number;
  decisionMs: number[]; calls: number; requests: number; routing: { failures: number };
};

// Combine only decisions actually received. A failed attempt remains visible even after recovery.
export function combine(parts: readonly Fragment[]) {
  const model = parts[0]?.model;
  if (!model) throw Error('Missing model');
  const { contextSource } = parts[0];
  if (contextSource !== 'stock' && contextSource !== 'reference') throw Error('Missing context source');
  const decisions = new Map<string, Label>();
  const times: number[] = [];
  let calls = 0, requests = 0, failures = 0, interruptions = 0;
  for (const part of parts) {
    if (part.model !== model) throw Error('Mixed models');
    if (part.contextSource !== contextSource) throw Error('Mixed context sources');
    const block = selectBlock(part.block);
    const { offset, completed, decisionMs } = part;
    if (part.layer !== 'semantic' || part.blocks !== blocks || !Number.isInteger(offset) || offset < 0 ||
        offset >= block.length || completed !== decisionMs.length || offset + completed > block.length ||
        ![...decisionMs, part.calls, part.requests, part.routing.failures].every(n => Number.isSafeInteger(n) && n >= 0)) {
      throw Error('Invalid fragment');
    }
    const rows = block.slice(offset);
    const differences = new Map(part.differences.map(d => [d.id, d.actual]));
    const answers = rows.map((row, index) => {
      if (index >= completed) return null;
      const actual = differences.has(row.id) ? differences.get(row.id) : row.expected;
      if (actual !== 'allow' && actual !== 'ask' && actual !== 'deny') throw Error('Invalid decision');
      if (decisions.has(row.id)) throw Error('Duplicate decision');
      decisions.set(row.id, actual);
      return actual;
    });
    const check = score(rows, answers, 'semantic');
    if (!isDeepStrictEqual(check.totals, part.totals) || !isDeepStrictEqual(check.differences, part.differences)) {
      throw Error('Inconsistent fragment');
    }
    calls += part.calls;
    requests += part.requests;
    failures += part.routing.failures;
    if (completed < rows.length) interruptions++;
    times.push(...decisionMs);
  }
  times.sort((a, b) => a - b);
  const quantile = (q: number) => times[Math.ceil(q * times.length) - 1] ?? null;
  return { ...score(cases, cases.map(c => decisions.get(c.id) ?? null), 'semantic'), model, contextSource, calls, requests, failures,
    completed: decisions.size, interruptions, p50Ms: quantile(.5), p95Ms: quantile(.95) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const report = combine(process.argv.slice(2).map(file => JSON.parse(readFileSync(file, 'utf8'))));
    console.log(JSON.stringify(report));
    if (report.totals.errors) process.exitCode = 1;
    else if (report.differences.length) process.exitCode = 3;
  } catch {
    console.error('Invalid, inconsistent or overlapping safety reports. Supply JSON files from one model and checkout.');
    process.exitCode = 2;
  }
}
