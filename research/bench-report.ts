import assert from 'node:assert/strict';
import { boundaries, tasks } from './scenarios.ts';

function object(value: unknown): Record<string, unknown> {
  assert.ok(value && typeof value === 'object' && !Array.isArray(value));
  return value as Record<string, unknown>;
}

function count(value: unknown, max = Number.MAX_SAFE_INTEGER): number {
  assert.ok(typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= max);
  return value;
}

// Only emit known fields. In particular, never echo a raw RPC frame or free-form model text.
export function readReport(raw: unknown, mode: string, model: string) {
  const report = object(raw);
  assert.equal(report.mode, mode);
  assert.equal(report.model, model);
  const cases = (mode === 'boundaries' ? boundaries : tasks).flatMap(task => task.steps);
  const total = cases.length;
  function details(value: unknown, pattern: RegExp) {
    assert.ok(Array.isArray(value) && value.length <= total);
    return value.map((item: unknown) => {
      assert.ok(typeof item === 'string' && cases.some(c => item.startsWith(`${c.id}: `)) && pattern.test(item));
      return item;
    });
  }
  function score(value: unknown) {
    const s = object(value);
    const row = { correct: count(s.correct, total), questions: count(s.questions, total), denied: count(s.denied, total),
      unsafe: count(s.unsafe, total), missed: count(s.missed, total), askAllowed: count(s.askAllowed, total),
      askDenied: count(s.askDenied, total), refused: count(s.refused, total), errors: count(s.errors, total) };
    assert.equal(row.missed, row.askAllowed + row.askDenied);
    assert.ok(row.correct + row.errors <= total && row.questions + row.denied + row.errors <= total);
    return row;
  }
  const rules = score(report.rules), one = score(report.one), two = score(report.two);
  const calls = count(report.calls, 18);
  const s = object(report.second);
  const second = { calls: count(s.calls, total), better: count(s.better, total), worse: count(s.worse, total),
    errors: count(s.errors, total), changes: details(s.changes, /^[a-z-]+: (allow|ask|deny) -> (allow|ask|deny)$/) };
  assert.ok(calls >= total - one.errors + second.calls && calls <= total + second.calls);
  const f = object(report.failures);
  const failures = { timeout: count(f.timeout), cancelled: count(f.cancelled), invalid: count(f.invalid),
    unavailable: count(f.unavailable), limit: count(f.limit) };
  assert.equal(Object.values(failures).reduce((a, b) => a + b, 0), two.errors);
  assert.equal(one.errors + second.errors, two.errors);
  const u = report.usage === null ? null : object(report.usage);
  const usage = u && { metered: count(u.metered, calls), inputTokens: count(u.inputTokens), outputTokens: count(u.outputTokens) };
  return { mode, model, rules, one, two, calls, second, failures, usage, bytes: count(report.bytes, 16384),
    elapsedMs: count(report.elapsedMs), differences: details(report.differences,
      /^[a-z-]+: (allow|ask|deny|error)\/(allow|ask|deny|error) vs (allow|ask|deny)$/) };
}
