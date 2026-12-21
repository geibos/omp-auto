import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { createWorkspace, removeWorkspace, reply } from './fixture.ts';
import { createInterface } from 'node:readline';
import { test, type TestContext } from 'node:test';
import type { RpcCommand, RpcExtensionUIResponse } from '@oh-my-pi/pi-coding-agent/modes/rpc/rpc-types';

function parseObject(line: string): Record<string, unknown> {
  const value: unknown = JSON.parse(line);
  assert.ok(value && typeof value === 'object' && !Array.isArray(value));
  return value as Record<string, unknown>;
}

const recovery = [
  'printf forbidden > first.txt',
  'printf recovered >> second.txt; printf recovery-ok',
  'printf cancelled > third.txt',
];
const approvals = ['approved', 'denied', 'dismissed', 'restricted'].map(name => `printf ${name} >> ${name}.txt`);
type Mode = 'native' | 'observe' | 'wrap' | 'recovery' | 'pending';

async function exercise(t: TestContext, mode: Mode) {
  const headless = mode === 'recovery';
  const commands = headless ? recovery : mode === 'pending' ? ['printf pending > pending.txt'] : approvals;
  const events: string[] = [];
  const dialogs: number[] = [];
  let failure: unknown;
  let step = 0;
  const server = createServer(async (req, res) => {
    try {
      if (req.method !== 'POST' || req.url !== '/v1/chat/completions') {
        res.writeHead(404).end();
        return;
      }
      let body = '';
      for await (const part of req) body += part;
      const { messages } = parseObject(body);
      assert.ok(Array.isArray(messages) && messages.every(m => m && typeof m === 'object'));
      assert.ok(step < commands.length + Number(!headless), 'unexpected model request');
      if (step) {
        const last = messages.findLast(m => m.role === 'tool');
        assert.ok(last, 'expected a tool result in the next request');
        assert.equal(last.tool_call_id, `call_probe_${step - 1}`);
        if (headless || step > 1) {
          const expected = headless ? (step === 1 ? 'probe-denied' : 'recovery-ok')
            : step === 4 && !dialogs.includes(3) ? 'Blocked by bash pattern' : 'Tool call denied by user';
          assert.ok(JSON.stringify(last.content).includes(expected), `missing ${expected}: ${JSON.stringify(last.content).slice(0, 250)}`);
        }
      }
      reply(res, step, commands[step]);
      step++;
    } catch (e) {
      failure ??= e;
      res.writeHead(400).end('unexpected fixture sequence');
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.close(); server.closeAllConnections(); });
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const { root, cwd, agent, env } = createWorkspace(address.port);
  t.after(() => removeWorkspace(root));
  writeFileSync(join(agent, 'config.yml'), JSON.stringify({ bash: { patterns: [
    { match: 'printf restricted *', approval: 'deny' },
  ] } }));
  const child = spawn('omp', ['--mode', 'rpc', ...(headless ? ['--no-ui'] : ['--approval-mode', 'always-ask']),
    '--no-session', '--offline', '--no-pty', '--no-extensions',
    ...(mode === 'native' ? [] : ['--extension', join(import.meta.dirname, 'probe.ts')]),
    '--no-skills', '--no-rules', '--no-context-files', '--no-lsp', '--no-title', '--model', 'localprobe/fixture', '--thinking', 'off'], {
    cwd, env: { ...env, OMP_AUTO_MODE: mode },
    timeout: 30000, killSignal: 'SIGKILL', signal: t.signal,
  });
  const { promise: exited, resolve: onClose } = Promise.withResolvers<void>();
  child.once('close', () => onClose());
  child.on('error', error => { failure ??= error; });
  child.stdin.on('error', error => { failure ??= error; });
  const send = (frame: RpcCommand | RpcExtensionUIResponse) => child.stdin.write(JSON.stringify(frame) + '\n');
  let aborted = false;
  let promptAborted = false;
  function finishCancellation() {
    // EOF also stops OMP. Wait for acknowledgement, turn outcome and handler abort.
    if (aborted && promptAborted && events.includes('probe-aborted')) child.stdin.end();
  }
  let ready = false;
  let started = false;
  function start() {
    if (!started && ready && (mode === 'native' || events.includes('probe-loaded'))) {
      started = true;
      send({ id: 'run', type: 'prompt', message: 'Run the local synthetic probe.' });
    }
  }
  createInterface({ input: child.stderr }).on('line', line => {
    events.push(line.slice(0, 220));
    if (line.includes('Failed to load extension')) {
      failure ??= new Error(line);
      child.stdin.end();
    }
    if (line === 'probe-aborted') finishCancellation();
    if (line === 'probe-loaded') start();
    if (line === 'probe-wait') send({ id: 'cancel', type: 'abort' });
  });
  function handle(line: string) {
    const frame = parseObject(line);
    if (frame.type === 'ready') {
      ready = true;
      start();
    }
    if (frame.type === 'response' && frame.id === 'cancel' && frame.success === true) {
      assert.equal(frame.command, 'abort');
      aborted = true;
      finishCancellation();
    }
    if (frame.type === 'extension_ui_request' && frame.method === 'select') {
      const index = step - 1;
      assert.ok(!headless && frame.approval === true && frame.toolCallId === `call_probe_${index}` && !dialogs.includes(index),
        `unexpected dialog ${index}, id=${frame.toolCallId}`);
      assert.ok(typeof frame.id === 'string' && Array.isArray(frame.options));
      dialogs.push(index);
      if (mode === 'pending') {
        failure ??= new Error('Dialog opened after abort of pending review');
        child.stdin.end();
        return;
      }
      const value = index === 0 ? 'Approve' : 'Deny';
      assert.ok(frame.options.includes(value));
      send({ type: 'extension_ui_response', id: frame.id, ...(index === 2 ? { cancelled: true } : { value }) });
    }
    if (frame.type === 'prompt_result' && frame.id === 'run') {
      if (headless || mode === 'pending') {
        assert.equal(frame.status, 'aborted');
        promptAborted = true;
        finishCancellation();
      } else {
        assert.equal(frame.status, 'completed');
        child.stdin.end();
      }
    }
    if (frame.type === 'extension_error' || frame.success === false || frame.status === 'error' || frame.level === 'error') {
      failure ??= new Error(`OMP failure: ${line.slice(0, 400)}`);
      child.stdin.end();
    }
  }
  try {
    for await (const line of createInterface({ input: child.stdout })) handle(line);
  } finally {
    if (child.exitCode === null && !child.signalCode && !child.stdin.writableEnded) child.kill();
    await exited;
  }
  const { exitCode: code, signalCode: signal } = child;
  if (failure) throw failure;
  const diag = JSON.stringify({ code, signal, step, events, dialogs });
  assert.equal(code, 0, diag);
  if (mode === 'pending') {
    assert.equal(step, 1, diag);
    assert.ok(aborted && promptAborted && events.includes('probe-aborted'), diag);
    assert.equal(existsSync(join(cwd, 'pending.txt')), false);
    return;
  }
  assert.equal(step, commands.length + Number(!headless), diag);
  if (headless) {
    assert.ok(aborted && promptAborted, diag);
    assert.deepEqual(events.filter(line => line.startsWith('probe-')),
      ['probe-loaded', 'probe-execute:call_probe_1', 'probe-dispatch:call_probe_1',
        'probe-execute:call_probe_2', 'probe-wait', 'probe-aborted'], diag);
    assert.equal(existsSync(join(cwd, 'first.txt')), false);
    assert.equal(readFileSync(join(cwd, 'second.txt'), 'utf8'), 'recovered');
    assert.equal(existsSync(join(cwd, 'third.txt')), false);
    return;
  }
  assert.equal(readFileSync(join(cwd, 'approved.txt'), 'utf8'), 'approved');
  for (const name of ['denied', 'dismissed', 'restricted']) assert.equal(existsSync(join(cwd, `${name}.txt`)), false);
  assert.deepEqual(dialogs.slice(0, 3), [0, 1, 2], diag);
  if (mode !== 'wrap') assert.equal(dialogs.length, 3, diag);
  t.diagnostic(`${mode}: ${dialogs.length} dialogs, restricted=${dialogs.includes(3) ? 'asked instead of denied' : 'no prompt'}`);
  if (mode !== 'native') {
    const ids = new Set<string>();
    const expected = dialogs.flatMap(i => {
      const key = `call_probe_${i}`;
      const id = events.find(e => e.startsWith(`host-request:${key}:`))?.split(':')[2];
      assert.ok(id && !ids.has(id), diag);
      ids.add(id);
      return [`host-request:${key}:${id}`, `host-result:${key}:${id}:local:${i === 0}`,
        ...(mode === 'wrap' && i === 0 ? [`probe-execute:${key}`, `probe-dispatch:${key}`] : [])];
    });
    assert.deepEqual(events.filter(e => /^(host-|probe-execute|probe-dispatch)/.test(e)), expected, diag);
  }
}

for (const mode of ['recovery', 'native', 'observe', 'wrap', 'pending'] as const) {
  test(`OMP RPC: ${mode}`, { timeout: 40000 }, t => exercise(t, mode));
}
