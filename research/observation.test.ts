import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Observation } from '../src/observation.ts';

test('same tool, different approval IDs, reversed resolutions and duplicate delivery', () => {
  const monitor = new Observation();
  monitor.call('bash', false);
  monitor.call('mcp__private_name', true);
  monitor.request('one', 'bash', true);
  monitor.request('two', 'mcp__private_name', false);
  monitor.request('two', 'mcp__private_name', false);
  monitor.resolve('two', false, 'local');
  monitor.resolve('one', true, 'extension');
  monitor.resolve('one', false, 'local');
  const report = monitor.summary();
  assert.match(report, /calls=2 requests=2 approved=1 denied=1 pending=0/);
  assert.match(report, /nested=1 hostOnly=1 extensionAnswers=1/);
  assert.doesNotMatch(report, /private_name|one|two/);
});

test('reset discards pending IDs; unbounded in-flight traffic reports incomplete data', () => {
  const monitor = new Observation();
  monitor.request('old', 'bash', true);
  monitor.reset();
  monitor.resolve('old', true, 'local');
  assert.match(monitor.summary(), /calls=0 requests=0 approved=0 denied=0 pending=0/);
  for (let i = 0; i < 2000; i++) monitor.request(String(i), 'eval', true);
  assert.match(monitor.summary(), /incomplete=true/);
});
