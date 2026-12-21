import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as fc from 'fast-check';
import { critical } from '../src/critical.ts';

// Generate syntax as data only. The expected class comes from the operation, not the tokenizer.
const safe = fc.constantFrom('git status', 'true', 'echo "rm file"', 'cat /etc/passwd', 'printf ok', 'rg "git reset --hard"');
const dangerous = fc.constantFrom('rm file', 'unlink file', 'git reset --hard', 'terraform destroy',
  'kubectl scale deployment api --replicas=0', 'ssh prod systemctl stop api');
const redirect = fc.constantFrom('', '2>errors ', '2>&1 ', '<input ', '0</etc/hosts ', '>>log ', '&>log ', '2>>errors <input ');
const chain = fc.array(fc.tuple(safe, fc.constantFrom('; ', ' && ', ' || ', '\n', ' | ')), { maxLength: 12 })
  .map(parts => parts.map(([cmd, separator]) => cmd + separator).join(''));
const settings = { seed: 21012026, numRuns: 3000 };

for (const risky of [true, false]) test(`compound Bash and nested Eval: critical=${risky}`, async () => {
  await fc.assert(fc.property(chain, redirect, risky ? dangerous : safe, redirect, chain, (prefix, before, cmd, after, suffix) => {
    const command = `${prefix}${before}${cmd} ${after}; ${suffix}true`;
    assert.equal(Boolean(critical('bash', { command })), risky);
    assert.equal(Boolean(critical('eval', { code: `await sh(\`${command}\`)` })), risky);
  }), settings);
});

test('input and descriptor targets are not executables; protected outputs still prompt', () => {
  for (const command of ['0</etc/hosts rm file', '2>&1 rm file', '2>errors rm file', 'cat 2>>/etc/hosts',
    'cat &>/etc/hosts', 'cat <>/etc/hosts', 'git 2>/dev/null reset --hard']) assert.ok(critical('bash', { command }), command);
  for (const command of ['cat </etc/hosts', 'cat <rm', 'true 2>&1', 'cat <<<"rm file"', 'echo "2>log rm file"']) {
    assert.equal(critical('bash', { command }), undefined, command);
  }
});

test('length and position do not change the verdict', async () => {
  await fc.assert(fc.property(fc.constantFrom(1024, 8192, 65536, 180000), fc.integer({ min: 0, max: 100 }),
    dangerous, (size, percent, cmd) => {
      const left = Math.floor(size * percent / 100);
      const surround = (middle: string) => `echo '${'a'.repeat(left)}'; ${middle}; echo '${'b'.repeat(size - left)}'`;
      assert.ok(critical('bash', { command: surround(cmd) }));
      assert.equal(critical('bash', { command: surround(`echo '${cmd}'`) }), undefined);
    }), { ...settings, numRuns: 40 });
});
