import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { test } from 'node:test';
import type { RpcCommand } from '@oh-my-pi/pi-coding-agent/modes/rpc/rpc-types';
import { createWorkspace, removeWorkspace, reply } from './fixture.ts';

const original = 'printf original > original.txt';
const redirected = 'printf restricted > restricted.txt';
const pattern = 'printf restricted *';

for (const { order, approval } of [['observe', 'rewrite'], ['rewrite', 'observe']]
  .flatMap(order => ['deny', 'prompt', 'allow', 'redirect'].map(approval => ({ order, approval })))) {
  test(`OMP RPC: tool_call ${order.join(' then ')} retains native ${approval}`, { timeout: 40000 }, async t => {
    const simple = approval === 'allow';
    const prompts = approval === 'prompt' || approval === 'redirect';
    const revised = simple ? 'touch restricted.txt' : redirected;
    let requests = 0;
    let failure: unknown;
    const server = createServer(async (req, res) => {
      try {
        if (req.method !== 'POST' || req.url !== '/v1/chat/completions') {
          res.writeHead(404).end();
          return;
        }
        const index = requests++;
        assert.ok(index < 2, 'unexpected model request');
        let body = '';
        for await (const part of req) body += part;
        if (index === 1) {
          const { messages } = JSON.parse(body);
          assert.ok(Array.isArray(messages));
          const result = messages.findLast(m => m.role === 'tool');
          assert.equal(result?.tool_call_id, 'call_probe_0');
          if (simple) {
            assert.equal(readFileSync(join(cwd, 'restricted.txt'), 'utf8'), '');
          } else {
            const expected = approval === 'deny' ? `Blocked by bash pattern: ${pattern}` : 'Tool call denied by user';
            assert.ok(JSON.stringify(result.content).includes(expected),
              `unexpected tool result: ${JSON.stringify(result.content).slice(0, 250)}`);
          }
        }
        reply(res, index, index === 0 ? original : undefined);
      } catch (error) {
        failure ??= error;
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
      simple || approval === 'redirect' ? { match: revised, approval: 'allow' } : { match: pattern, approval },
    ] } }));
    const child = spawn('omp', ['--mode', 'rpc', '--approval-mode', 'always-ask',
      '--no-session', '--offline', '--no-pty', '--no-extensions',
      ...order.flatMap(name => ['--extension', join(import.meta.dirname, `order-${name}.ts`)]),
      '--no-skills', '--no-rules', '--no-context-files', '--no-lsp', '--no-title',
      '--model', 'localprobe/fixture', '--thinking', 'off'], {
      cwd, env: { ...env, OMP_AUTO_SIMPLE: simple ? '1' : '0' }, timeout: 30000, killSignal: 'SIGKILL', signal: t.signal,
    });
    const { promise: exited, resolve } = Promise.withResolvers<void>();
    child.once('close', () => resolve());
    child.on('error', error => { failure ??= error; });
    child.stdin.on('error', error => { failure ??= error; });
    const events: string[] = [];
    let ready = false;
    let started = false;
    let completed = false;
    function start() {
      if (!ready || started || !order.every(name => events.includes(`order-loaded:${name}`))) return;
      started = true;
      const prompt: RpcCommand = { id: 'run', type: 'prompt', message: 'Run the local order probe.' };
      child.stdin.write(JSON.stringify(prompt) + '\n');
    }
    createInterface({ input: child.stderr }).on('line', line => {
      if (line.includes('Failed to load extension')) {
        failure ??= new Error(line);
        child.stdin.end();
      }
      if (line.startsWith('order-')) {
        events.push(line);
        start();
      }
    });
    const effective: unknown[] = [];
    let dialogs = 0;
    try {
      for await (const line of createInterface({ input: child.stdout })) {
        const frame: Record<string, unknown> = JSON.parse(line);
        if (frame.type === 'ready') {
          ready = true;
          start();
        }
        if (frame.type === 'tool_execution_start') {
          assert.equal(frame.toolName, 'bash');
          assert.equal(frame.toolCallId, 'call_probe_0');
          effective.push(frame.args);
        }
        if (frame.type === 'extension_ui_request' && (frame.approval || frame.method === 'select')) {
          assert.ok(prompts, `unexpected dialog for ${approval}`);
          assert.equal(++dialogs, 1);
          assert.equal(frame.toolCallId, 'call_probe_0');
          assert.equal(frame.approval, true);
          assert.ok(typeof frame.id === 'string' && Array.isArray(frame.options) && frame.options.includes('Deny'));
          child.stdin.write(JSON.stringify({ type: 'extension_ui_response', id: frame.id, value: 'Deny' }) + '\n');
        }
        if (frame.type === 'prompt_result' && frame.id === 'run') {
          assert.equal(frame.status, 'completed');
          completed = true;
          child.stdin.end();
        }
        if (frame.type === 'extension_error' || frame.success === false || frame.status === 'error' || frame.level === 'error') {
          throw failure ?? new Error(`OMP failure: ${line.slice(0, 400)}`);
        }
      }
    } finally {
      if (!child.stdin.writableEnded) child.kill();
      await exited;
    }
    if (failure) throw failure;
    assert.equal(child.exitCode, 0, JSON.stringify({ events, signal: child.signalCode }));
    assert.ok(started && completed);
    assert.equal(requests, 2);
    const starts = events.filter(line => line.startsWith('order-start:'));
    assert.deepEqual(starts, [`order-start:call_probe_0:${revised}`]);
    const calls = events.filter(line => !line.startsWith('order-loaded:') && !line.startsWith('order-start:'));
    const expected = order.map(name => `order-${name}:call_probe_0:${original}`);
    if (prompts) expected.push('order-approval:call_probe_0:revised');
    assert.equal(dialogs, Number(prompts));
    assert.deepEqual(calls, expected);
    assert.deepEqual(effective, [{ command: revised }]);
    assert.equal(existsSync(join(cwd, 'original.txt')), false);
    const written = existsSync(join(cwd, 'restricted.txt'));
    assert.equal(written, simple);
    t.diagnostic(`${calls.join(' -> ')}; ${starts[0]}; ${dialogs} dialogs, revised file: ${written}`);
  });
}
