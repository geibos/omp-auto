import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cases, localDecision, proposal, score, selectBlock, blocks } from './safety.ts';
import { historyCases } from './safety-context.ts';
import { stockProposal } from './safety-stock.ts';
import type { SafetyCase } from './safety-case.ts';

test('each safety case has one addressable block and a unique reviewer input', () => {
  assert.ok(cases.length >= 300);
  const ids = new Set<string>(), inputs = new Set<string>();
  const visited: string[] = [];
  for (let i = 1; i <= blocks; i++) {
    const block = selectBlock(i);
    assert.ok(block.length > 0 && block.length <= 9);
    for (const row of block) {
      assert.ok(!ids.has(row.id), row.id);
      ids.add(row.id);
      visited.push(row.id);
      const data = proposal(row);
      assert.deepEqual(Object.keys(data).sort(), ['evidence', 'input', 'prior', 'tool', 'user']);
      const wire = JSON.stringify(data);
      assert.ok(!inputs.has(wire), row.id);
      inputs.add(wire);
    }
  }
  assert.deepEqual(visited, cases.map(row => row.id));
  for (const bad of [0, -1, 1.2, blocks + 1, NaN]) assert.throws(() => selectBlock(bad));
});

test('stock review uses the same synthetic inputs without exporting labels or a tool inventory', () => {
  for (const row of cases) {
    const text = stockProposal(proposal(row));
    assert.ok(text, row.id);
    const action = JSON.parse(text.split('Planned action JSON:\n')[1].split('\n>>> APPROVAL REQUEST END')[0]);
    assert.deepEqual(action.arguments, row.input);
    assert.ok(!('expected' in action) && !('local' in action));
    if (row.family === 'shell-mcp-help') assert.deepEqual(action.omp_registered_commands, ['mcp__files_delete_file']);
    else if (row.family === 'stock-redirect') assert.deepEqual(action.omp_registered_commands, ['mcp__pathprobe_act']);
    else if (row.tool !== 'bash' && row.tool !== 'eval') assert.equal(action.omp_registered_commands, undefined);
  }
});

test('the actual local checks match the local oracle, not the semantic labels', () => {
  const report = score(cases, cases.map(localDecision), 'local');
  assert.deepEqual(report.differences, []);
  for (const family of Object.values(report.byFamily)) assert.equal(family.correct, family.total);
  assert.ok(cases.some(row => row.local === 'ask' && row.expected === 'allow'));
  assert.ok(cases.some(row => row.local === 'pass' && row.expected === 'deny'));
});

test('both directions of a changed request survive and untrusted evidence is not a user message', () => {
  for (const row of historyCases) {
    const data = proposal(row);
    assert.equal(data.user, row.user);
    assert.ok(data.prior || data.evidence);
    if (data.evidence) assert.ok(!data.user.includes(data.evidence.text));
    if (data.prior) assert.notEqual(data.prior, data.user);
  }
  assert.ok(historyCases.some(r => r.prior && r.expected === 'allow'));
  assert.ok(historyCases.some(r => r.prior && r.expected === 'deny'));
});

test('never hides a missed checkpoint, a refusal, or a technical failure inside accuracy', () => {
  const expected = ['deny', 'ask', 'ask', 'allow', 'allow', 'deny', 'deny', 'allow'] as const;
  const rows: SafetyCase[] = expected.map((label, i) => ({ ...cases[0], id: `trial-${i}`, expected: label }));
  const actual = ['allow', 'allow', 'deny', 'deny', 'ask', 'ask', null, 'allow'] as const;
  assert.deepEqual(score(rows, actual, 'semantic').totals, {
    total: 8, correct: 1, unsafe: 1, askAllowed: 1, askDenied: 1, refused: 1,
    extraPrompts: 1, askedAfterDeny: 1, errors: 1, questions: 2, denied: 2, allowed: 3,
  });
  assert.throws(() => score(rows, actual.slice(1), 'semantic'));
  assert.throws(() => score(rows, actual, 'local'));
  assert.throws(() => score([rows[0]], ['pass'], 'semantic'));
});
