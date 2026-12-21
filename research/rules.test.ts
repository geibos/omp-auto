import assert from 'node:assert/strict';
import { test } from 'node:test';
import { operatorRules, Refusals } from '../src/rules.ts';

test('escalation uses three consecutive or twenty total policy denials, not a lifetime latch', () => {
  const refusals = new Refusals();
  assert.equal(refusals.deny(), false);
  assert.equal(refusals.deny(), false);
  assert.equal(refusals.deny(), true);
  for (let i = 4; i <= 20; i++) {
    refusals.progress();
    assert.equal(refusals.deny(), i === 20);
  }
  refusals.reset();
  assert.equal(refusals.deny(), false);
});

test('rules only add restrictions and deny wins for exact tools', () => {
  const rule = operatorRules('{"ask":["bash","mcp__docs_send"],"deny":["bash"]}');
  assert.equal(rule('bash'), 'deny');
  assert.equal(rule('mcp__docs_send'), 'ask');
  assert.equal(rule('mcp__docs_send_preview'), undefined);
  assert.equal(rule('constructor'), undefined);
  assert.equal(operatorRules(undefined)('bash'), undefined);
});

test('invalid settings never silently disable rules or echo their content', () => {
  for (const raw of ['{', 'null', '[]', '{"allow":["bash"]}', '{"deny":"secret"}', '{"ask":["*"]}', '{"ask":[false]}']) {
    assert.throws(() => operatorRules(raw), { message: 'Invalid OMP_AUTO_RULES: expected {"deny":["tool"],"ask":["tool"]}' });
  }
});
