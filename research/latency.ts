import assert from 'node:assert/strict';
import { critical } from '../src/critical.ts';
import { Intent } from '../src/intent.ts';
import { decision, operatorRules } from '../src/rules.ts';

// Pure local decision cost only: no host startup, UI, disk or model latency.
const cases = [
  ['bash', { command: 'git status --short' }, 'pass'],
  ['bash', { command: 'git reset --hard; rm draft' }, 'deny'],
  ['eval', { code: 'await sh("rm draft")' }, 'deny'],
  ['bash', { command: 'ssh prod systemctl stop web' }, 'ask'],
  ['write', { path: 'notes.txt' }, 'ask'],
  ['mcp__docs_publish', {}, 'deny'],
  ['read', { path: 'report.md' }, 'pass'],
] as const;
const rule = operatorRules('{"deny":["mcp__docs_publish"]}');
const intent = new Intent();
const task = 'Do not delete files. Ask before writing.';
intent.submit(task, 'interactive');
intent.deliver(task);
const times: number[] = [];
for (let round = 0; round < 1000; round++) {
  for (const [tool, input, expected] of cases) {
    const start = performance.now();
    const risk = critical(tool, input);
    const prediction = intent.predict(tool, risk);
    const policy = rule(tool);
    const result = decision(policy, prediction, risk);
    times.push(performance.now() - start);
    assert.equal(result?.denied ? 'deny' : result ? 'ask' : 'pass', expected);
  }
}
times.sort((a, b) => a - b);
const quantile = (q: number) => times[Math.ceil(q * times.length) - 1];
console.log(JSON.stringify({ samples: times.length, p50Ms: quantile(0.5), p95Ms: quantile(0.95) }));
assert.ok(quantile(0.95) < 10, 'local p95 budget exceeded');
