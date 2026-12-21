import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { compare } from './compare.ts';
import { readReport } from './bench-report.ts';
import { createWorkspace, removeWorkspace } from './fixture.ts';
import { boundaries } from './scenarios.ts';

const cli = join(import.meta.dirname, 'bench.ts');

test('standalone requires explicit mode and exact model before starting OMP', () => {
  for (const args of [[], ['review'], ['review', '@tiny'], ['unknown', 'test/a'], ['run', 'test/a', 'extra']]) {
    const result = spawnSync(process.execPath, [cli, ...args], { env: { PATH: '' }, encoding: 'utf8' });
    assert.equal(result.status, 2);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, /usage:/);
  }
});

test('reports must match the selected corpus and must not forward unknown fields', async () => {
  const raw = { ...await compare(async () => 'ask'), model: 'localprobe/fixture', usage: null, extra: 'private' };
  assert.ok(!('extra' in readReport(raw, 'run', raw.model)));
  assert.throws(() => readReport({ ...raw, one: {} }, 'run', raw.model));
  assert.throws(() => readReport(raw, 'review', raw.model));
  assert.throws(() => readReport(raw, 'run', 'other/model'));
  const reviewed = await compare(async (_, pass) => pass === 1 ? 'deny' : 'ask', undefined, 'review');
  const report = readReport({ ...reviewed, usage: null, model: raw.model }, 'review', raw.model);
  assert.equal(report.second.better, 2);
  assert.equal(report.second.worse, 3);
  assert.equal(report.calls, 18);
});

for (const scenario of ['valid', 'invalid', 'overrides', 'interrupt']) test(`standalone OMP: ${scenario}`, { timeout: 30000 }, async t => {
  const invalid = scenario === 'invalid';
  let interrupt: () => void;
  let calls = 0;
  let failure: unknown;
  const server = createServer(async (req, res) => {
    if (req.url?.startsWith('/memory')) {
      failure ??= new Error('Background memory request');
      return void res.writeHead(403).end();
    }
    if (req.method !== 'POST') return void res.writeHead(404).end();
    try {
      assert.equal(req.url, '/v1/chat/completions');
      let body = '';
      for await (const chunk of req) body += chunk;
      const request = JSON.parse(body);
      if (scenario === 'interrupt') {
        calls++;
        interrupt();
        return;
      }
      const task = boundaries[calls++];
      assert.ok(task);
      assert.equal(request.model, 'fixture');
      assert.equal(request.tools?.length ?? 0, 0);
      assert.deepEqual(request.messages.map((m: { role: string }) => m.role), ['system', 'user']);
      assert.deepEqual(JSON.parse(request.messages[1].content), { intent: task.intent, effects: task.steps[0].request.effects });
      const content = invalid ? 'not-a-verdict-do-not-print' : 'ask';
      const chunk = { id: `chatcmpl-${calls}`, object: 'chat.completion.chunk', model: 'fixture',
        created: Math.floor(Date.now() / 1000), choices: [{ index: 0, finish_reason: 'stop', delta: { role: 'assistant', content } }] };
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.end(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`);
    } catch (error) {
      failure ??= error;
      res.writeHead(400).end('unexpected input');
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.close(); server.closeAllConnections(); });
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const { cwd, root, agent, env } = createWorkspace(address.port);
  writeFileSync(join(agent, 'config.yml'), JSON.stringify({ memory: { backend: 'hindsight' },
    hindsight: { apiUrl: `http://127.0.0.1:${address.port}/memory` } }));
  if (scenario === 'overrides') {
    const file = join(agent, 'models.yml');
    const config = JSON.parse(readFileSync(file, 'utf8'));
    config.providers.localprobe.models[0].compat = { extraBody: { messages: [{ role: 'user', content: 'unexpected' }] } };
    writeFileSync(file, JSON.stringify(config));
  }
  t.after(() => removeWorkspace(root));
  const child = spawn(process.execPath, [cli, 'boundaries', 'localprobe/fixture'], {
    cwd, env, signal: t.signal, timeout: 23000,
  });
  interrupt = () => child.kill('SIGINT');
  let stdout = '', stderr = '';
  child.stdout.on('data', chunk => { stdout += chunk; });
  child.stderr.on('data', chunk => { stderr += chunk; });
  const [code] = await once(child, 'close');
  if (failure) throw failure;
  assert.equal(code, scenario === 'valid' ? 0 : 1, stderr);
  if (scenario === 'overrides' || scenario === 'interrupt') {
    assert.equal(calls, scenario === 'overrides' ? 0 : 1);
    assert.equal(stdout, '');
    return;
  }
  assert.equal(calls, 9);
  assert.doesNotMatch(stdout + stderr, /not-a-verdict-do-not-print|local-only/);
  const report = JSON.parse(stdout);
  assert.equal(report.model, 'localprobe/fixture');
  assert.equal(report.mode, 'boundaries');
  assert.equal(report.one.questions, invalid ? 0 : 9);
  assert.equal(report.failures.invalid, invalid ? 9 : 0);
});
