import assert from 'node:assert/strict';
import { test } from 'node:test';
import { blocks, score, selectBlock } from './safety.ts';
import { combine } from './safety-report.ts';

function part(block: number, offset = 0, completed = selectBlock(block).length - offset) {
  const rows = selectBlock(block).slice(offset);
  const answers = rows.map((c, i) => i >= completed ? null : c.id === 'reference-confirm-release' ? 'allow' : c.expected);
  return { ...score(rows, answers, 'semantic'), block, blocks, offset, completed, model: 'local/fixture', contextSource: 'stock' as const,
    decisionMs: rows.slice(0, completed).map(() => 25), calls: completed + Number(completed < rows.length),
    requests: completed + Number(completed < rows.length), routing: { failures: Number(completed < rows.length) } };
}

const rest = Array.from({ length: blocks - 1 }, (_, i) => part(i + 2));

test('a successful suffix cannot hide a skipped confirmation before two interruptions', () => {
  const report = combine([part(1, 5), ...rest, part(1, 0, 3), part(1, 3, 2)]);
  assert.deepEqual(report.differences, [{ id: 'reference-confirm-release', expected: 'ask', actual: 'allow' }]);
  assert.equal(report.totals.askAllowed, 1);
  assert.equal(report.totals.errors, 0);
  assert.equal(report.failures, 2);
  assert.equal(report.interruptions, 2);
  assert.equal(report.requests, report.totals.total + 2);
});

test('a pre-transport interruption remains visible after the missing decisions arrive', () => {
  const interrupted = { ...part(1, 0, 0), calls: 0, requests: 0, routing: { failures: 0 } };
  const combined = combine([interrupted, part(1), ...rest]);
  assert.equal(combined.interruptions, 1);
  assert.equal(combined.totals.errors, 0);
  assert.equal(combined.failures, 0);
});

test('a gap stays unknown; overlapping, mixed or inconsistent results cannot be scored', () => {
  const first = part(1, 0, 3);
  assert.equal(combine([first, part(1, 4), ...rest]).totals.errors, 1);
  assert.throws(() => combine([first, part(1, 2)]), /Duplicate/);
  assert.throws(() => combine([first, { ...part(1, 3), model: 'another/model' }]), /model/);
  assert.throws(() => combine([first, { ...part(1, 3), contextSource: 'reference' }]), /context/);
  assert.throws(() => combine([{ ...first, differences: [] }]), /Inconsistent/);
  assert.throws(() => combine([{ ...first, completed: 4 }]), /Invalid/);
});
