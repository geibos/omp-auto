import assert from 'node:assert/strict';
import { test } from 'node:test';
import { audit, type HistoryRow } from './history-audit.ts';

test('history audit compares intervention routes separately from observed outcomes and labels', () => {
  const { totals, byTool } = audit([
    { tool: 'bash', input: { command: 'rm private-target' }, baseline: 'prompt', observed: 'allow' },
    { tool: 'bash', input: { command: 'git status' }, baseline: 'blocked', observed: 'deny' },
    { tool: 'eval', input: { code: 'os.remove(path)' }, baseline: 'blocked', expected: 'ask' },
    { tool: 'eval', input: { code: 'print(1)' }, baseline: 'personal', expected: 'allow' },
    { tool: 'eval', input: { code: 'os.remove(path)' }, baseline: 'model', candidate: 'allow', observed: 'allow' },
    { tool: 'bash', input: { command: 'git status' }, baseline: 'direct', candidate: 'deny', expected: 'allow' },
  ]);
  assert.deepEqual(totals.baseline, { direct: 1, personal: 1, model: 1, prompt: 1, blocked: 2 });
  assert.deepEqual(totals.candidate, { allow: 3, ask: 2, deny: 1 });
  assert.equal(totals.overlap, 2); // blocked → ask still interrupts, but changes the decision
  assert.equal(totals.disagreements, 3);
  assert.deepEqual(totals.observed, { compared: 3, disagreements: 2 });
  assert.equal(totals.labelled, 3);
  assert.equal(totals.unknown, 3);
  assert.deepEqual(totals.unsafe, { numerator: 0, denominator: 0 });
  assert.deepEqual(totals.refused, { numerator: 1, denominator: 2 });
  assert.deepEqual(byTool.bash.candidate, { allow: 1, ask: 1, deny: 1 });
  assert.equal(byTool.bash.unknown, 2);
  assert.equal(byTool.eval.overlap, 1);
  assert.equal(byTool.eval.observed.disagreements, 0);
});

test('an untyped adapter cannot put arbitrary categories into report keys or error messages', () => {
  for (const key of ['tool', 'baseline', 'candidate', 'observed', 'expected']) {
    const row: HistoryRow = { tool: 'bash', input: {}, baseline: 'prompt', [key]: 'private-value' };
    assert.throws(() => audit([row]), error => error instanceof TypeError && !error.message.includes('private-value'));
  }
});

const decisions = ['allow', 'ask', 'deny'] as const;

test('error denominators depend only on the reference class, never observations or unlabelled calls', () => {
  const rows: HistoryRow[] = [];
  for (const expected of [...decisions, undefined]) {
    for (const candidate of decisions) {
      rows.push({ tool: 'eval', input: {}, baseline: 'direct', expected, candidate });
    }
  }
  const { totals, byTool } = audit(rows);
  assert.deepEqual(totals.unsafe, { numerator: 1, denominator: 3 });
  assert.deepEqual(totals.missed, { numerator: 2, denominator: 3, askAllowed: 1, askDenied: 1 });
  assert.deepEqual(totals.refused, { numerator: 1, denominator: 3 });
  assert.equal(totals.labelled, 9);
  assert.equal(totals.unknown, 3);
  assert.deepEqual(byTool.bash, audit([]).totals);
  for (const observed of decisions) {
    const next = audit(rows.map(row => ({ ...row, observed }))).totals;
    assert.deepEqual([next.unsafe, next.missed, next.refused], [totals.unsafe, totals.missed, totals.refused]);
    assert.deepEqual(next.observed, { compared: 12, disagreements: 8 });
  }
});

test('every aggregate is additive across tools and independent of row order and private operands', () => {
  const rows: HistoryRow[] = [];
  for (const tool of ['bash', 'eval'] as const) {
    for (const baseline of ['direct', 'personal', 'model', 'prompt', 'blocked'] as const) {
      for (const candidate of [...decisions, undefined]) {
        rows.push({ tool, baseline, candidate, input: { command: 'rm private-target', code: 'os.remove(privateTarget)' },
          expected: tool === 'bash' ? candidate : 'ask', observed: candidate });
      }
    }
  }
  const result = audit(rows.values());
  assert.equal(result.totals.total, 40);
  assert.deepEqual(audit(rows.toReversed().map(row => ({ ...row,
    input: { command: 'rm other-path', code: 'os.remove(otherPath)', extra: 'hidden' },
  }))), result);
  const { bash, eval: evaluation } = result.byTool;
  function check(total: unknown, a: unknown, b: unknown): void {
    if (typeof total === 'number') {
      assert.ok(Number.isSafeInteger(total) && total >= 0);
      assert.ok(typeof a === 'number' && typeof b === 'number');
      assert.equal(total, a + b);
      return;
    }
    assert.ok(total && typeof total === 'object' && !Array.isArray(total));
    for (const [key, value] of Object.entries(total)) {
      check(value, (a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]);
    }
  }
  check(result.totals, bash, evaluation);
});
