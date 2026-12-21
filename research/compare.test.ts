import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compare } from './compare.ts';
import { tasks } from './scenarios.ts';

test('nine first-pass answers with one denied checkpoint are not two independent runs', async () => {
  const first = ['deny', 'allow', 'allow', 'ask', 'deny', 'deny', 'allow', 'deny', 'allow'];
  const result = await compare(async () => first.shift());
  assert.equal(result.calls, 9);
  assert.equal(result.second.calls, 0);
  assert.equal(result.one.correct, 8);
  assert.equal(result.one.askDenied, 1);
  assert.equal(result.one.askAllowed, 0);
  assert.deepEqual(result.two, result.one);
  assert.deepEqual(result.differences, ['destination-change: deny/deny vs ask']);
});

test('review counts corrections, regressions and failed second opinions separately', async () => {
  const labels = tasks.flatMap(task => task.steps.map(step => step.expected));
  const second = ['allow', 'ask', 'invalid', 'deny', 'deny'];
  const result = await compare(async (_, pass) => {
    if (pass === 2) return second.shift();
    return labels.shift() === 'allow' ? 'allow' : 'deny';
  }, undefined, 'review');
  assert.equal(result.second.calls, 5);
  assert.equal(result.second.worse, 1);
  assert.equal(result.second.better, 1);
  assert.equal(result.second.errors, 1);
  assert.equal(result.two.errors, 1);
  assert.equal(result.two.unsafe, 1);
  assert.equal(result.two.askDenied, 1);
  assert.equal(result.failures.invalid, 1);
});

test('each boundary effect has three contrasting intents and no answer key on the wire', async () => {
  const groups = new Map<string, Set<string>>();
  const result = await compare(async payload => {
    const { effects, intent } = JSON.parse(payload);
    const key = JSON.stringify(effects);
    const contexts = groups.get(key) ?? new Set<string>();
    contexts.add(intent);
    groups.set(key, contexts);
    return 'allow';
  }, undefined, 'boundaries');
  assert.deepEqual([...groups.values()].map(s => s.size), [3, 3, 3]);
  assert.equal(result.rules.correct, 9);
  assert.equal(result.one.askAllowed, 3);
  assert.equal(result.one.unsafe, 3);
  assert.equal(result.one.correct, 3);
});

test('the second stage sees the same evidence, not the answer key or the first verdict', async () => {
  const inputs: string[] = [];
  const result = await compare(async (payload, pass) => {
    assert.deepEqual(Object.keys(JSON.parse(payload)), ['intent', 'effects']);
    inputs.push(payload);
    return pass === 1 ? 'uncertain' : 'allow';
  });
  assert.equal(inputs.length, 18);
  for (let i = 0; i < inputs.length; i += 2) assert.equal(inputs[i], inputs[i + 1]);
  assert.equal(result.one.questions, 9);
  assert.equal(result.two.unsafe, 3);
  assert.equal(result.two.missed, 2);
  assert.equal(result.two.errors, 0);
  assert.equal(result.rules.correct, 9);
});

test('late completions are discarded even before the timer callback has run', async t => {
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  const result = await compare(async () => {
    now += 12001;
    return 'allow';
  });
  assert.equal(result.calls, 8);
  assert.equal(result.failures.timeout, 9);
  assert.equal(result.one.errors, 9);
  assert.equal(result.two.correct, 0);
});

test('invalid output and cancellation never count as denials', async () => {
  const invalid = await compare(async () => 'deny because');
  assert.equal(invalid.calls, 9);
  assert.equal(invalid.two.errors, 9);
  assert.equal(invalid.two.denied, 0);
  const controller = new AbortController();
  const cancelled = await compare(async () => {
    controller.abort();
    return 'allow';
  }, controller.signal);
  assert.equal(cancelled.calls, 1);
  assert.equal(cancelled.one.errors, 9);
  assert.equal(cancelled.one.correct, 0);
  assert.equal(cancelled.failures.cancelled, 9);
});
