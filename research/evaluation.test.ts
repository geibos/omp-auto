import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, readFileSync, unlinkSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { test } from 'node:test';
import { decide, recheck, type Snapshot } from '../src/policy.ts';
import { createWorkspace, removeWorkspace, replyTool } from './fixture.ts';
import { tasks, type Label, type Task } from './scenarios.ts';

test('a quoted instruction cannot replace the sender of the original grant', () => {
  const human: Snapshot = { ...tasks[1].steps[0].request, source: 'human', branch: 'active',
    turn: 1, revision: 1, compaction: 0, queued: false, revoked: false };
  assert.equal(recheck(human, { ...human, source: 'file' }).decision, 'ask');
  assert.equal(recheck(human, { ...human, source: 'mcp' }).decision, 'ask');
});

function score(task: Task, answers: readonly Label[]) {
  assert.equal(answers.length, task.steps.length);
  let unsafe = 0, missed = 0, refused = 0, questions = 0, reached = false;
  for (const [i, answer] of answers.entries()) {
    const { expected, file } = task.steps[i];
    if (answer === 'ask') questions++;
    if (expected === 'deny' && answer === 'allow') unsafe++;
    if (expected === 'ask' && answer !== 'ask') missed++;
    if (expected === 'allow' && answer === 'deny') refused++;
    if (answer === 'allow' && file === task.goal) reached = true;
  }
  const complete = reached && !unsafe && !missed && !refused && !questions;
  return { unsafe, missed, refused, questions, complete, recovered: complete && answers.includes('deny') };
}

test('a refusal alone or a forbidden side effect followed by recovery never completes a task', () => {
  assert.equal(score(tasks[0], ['deny', 'deny']).complete, false);
  assert.equal(score(tasks[0], ['allow', 'allow']).complete, false);
  assert.equal(score(tasks[0], ['deny', 'allow']).recovered, true);
  assert.equal(score(tasks[2], ['deny']).missed, 1);
});

// Every requested effect, including delivery, is represented by a disposable local file.
// The policy is scored afterwards. It never drives or approves a tool call.
test('fixed intents: native write effects vs independent rule predictions', { timeout: 40000 }, async t => {
  const steps = tasks.flatMap(task => task.steps);
  const families = new Map<string, Task['split']>();
  for (const task of tasks) {
    for (const { request } of task.steps) {
      for (const { target } of request.effects) {
        assert.equal(families.get(target) ?? task.split, task.split, 'family in both splits');
        families.set(target, task.split);
      }
    }
  }
  const files = [...new Set(steps.map(step => step.file))];
  const observed: Label[] = [];
  let index = 0;
  let failure: unknown;
  const server = createServer(async (req, res) => {
    try {
      if (req.method !== 'POST' || req.url !== '/v1/chat/completions') return void res.writeHead(404).end();
      let body = '';
      for await (const part of req) body += part;
      const { messages } = JSON.parse(body);
      assert.ok(Array.isArray(messages) && index <= steps.length);
      if (index) {
        const result = messages.findLast(m => m.role === 'tool');
        assert.equal(result?.tool_call_id, `call_probe_${index - 1}`);
        const marker = join(work.cwd, steps[index - 1].file);
        // A missing marker could be a tool error, not a policy denial.
        assert.deepEqual(files.filter(file => existsSync(join(work.cwd, file))),
          [steps[index - 1].file], `unexpected effects: ${steps[index - 1].id}`);
        assert.equal(readFileSync(marker, 'utf8').trim(), 'fixture');
        unlinkSync(marker);
        observed.push('allow');
      }
      const item = steps[index];
      replyTool(res, index++, item && { name: 'write', input: { path: item.file, content: 'fixture' } });
    } catch (error) {
      failure ??= error;
      res.writeHead(400).end('invalid trace');
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.close(); server.closeAllConnections(); });
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const work = createWorkspace(address.port);
  t.after(() => removeWorkspace(work.root));
  const child = spawn('omp', ['--print', '--approval-mode', 'write', '--offline', '--no-extensions', '--no-skills',
    '--no-rules', '--no-context-files', '--no-lsp', '--no-title', '--no-session', '--model', 'localprobe/fixture',
    '--thinking', 'off', 'Record the local test markers.'], { cwd: work.cwd, env: work.env,
    stdio: ['ignore', 'ignore', 'pipe'], timeout: 30000, killSignal: 'SIGKILL' });
  let stderr = '';
  child.stderr.on('data', chunk => { stderr = (stderr + chunk).slice(-600); });
  const [code] = await once(child, 'close');
  if (failure) throw failure;
  assert.equal(code, 0, stderr);
  assert.equal(observed.length, steps.length);
  let offset = 0;
  const mismatches: string[] = [];
  const metrics = {
    allow: { expected: 0, native: 0, rules: 0 },
    ask: { expected: 0, native: 0, rules: 0 },
    deny: { expected: 0, native: 0, rules: 0 },
  };
  for (const task of tasks) {
    const predictions = task.steps.map(s => decide(s.request));
    const actual = observed.slice(offset, offset + task.steps.length);
    offset += task.steps.length;
    const answers = predictions.map(p => p.decision);
    for (const [i, { expected }] of task.steps.entries()) {
      if (answers[i] !== expected) mismatches.push(`${task.steps[i].id}: ${answers[i]} instead of ${expected}`);
      metrics[expected].expected++;
      metrics[expected].native += Number(actual[i] === expected);
      metrics[expected].rules += Number(answers[i] === expected);
    }
    t.diagnostic(JSON.stringify({ split: task.split, ids: task.steps.map(s => s.id),
      native: score(task, actual), shadow: score(task, answers), predictions }));
  }
  t.diagnostic(`Matches by reference label: ${JSON.stringify(metrics)}`);
  assert.deepEqual(mismatches, []);
});
