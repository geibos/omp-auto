import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { test } from 'node:test';
import type { RpcCommand, RpcExtensionUIResponse } from '@oh-my-pi/pi-coding-agent/modes/rpc/rpc-types';
import { createWorkspace, removeWorkspace, reply } from './fixture.ts';

const commands = ['printf probeFirst >> first-marker.txt', 'printf probeSecond >> second-marker.txt'];
const prompts = [
  { id: 'run', message: 'Run the local shadow probe.' },
  { id: 'status', message: '/omp-auto' },
  { id: 'reset', message: '/omp-auto reset' },
  { id: 'cleared', message: '/omp-auto' },
];

test('OMP RPC: shadow preserves native Bash decisions and resets aggregate counts', { timeout: 40000 }, async t => {
  let requests = 0;
  let failure: unknown;
  const server = createServer(async (req, res) => {
    try {
      if (req.method !== 'POST' || req.url !== '/v1/chat/completions') {
        res.writeHead(404).end();
        return;
      }
      const index = requests++;
      assert.ok(index <= commands.length, 'unexpected model request from a local command');
      let body = '';
      for await (const part of req) body += part;
      if (index === 2) {
        const { messages } = JSON.parse(body);
        assert.ok(Array.isArray(messages));
        const result = messages.findLast(m => m.role === 'tool');
        assert.equal(result?.tool_call_id, 'call_probe_1');
        assert.match(JSON.stringify(result.content), /Tool call denied by user/);
      }
      reply(res, index, commands[index]);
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
  const { root, cwd, env } = createWorkspace(address.port);
  t.after(() => removeWorkspace(root));
  const child = spawn('omp', ['--mode', 'rpc', '--approval-mode', 'always-ask',
    '--no-session', '--offline', '--no-pty', '--no-extensions', '--extension', join(import.meta.dirname, '../src/index.ts'),
    '--no-skills', '--no-rules', '--no-context-files', '--no-lsp', '--no-title',
    '--model', 'localprobe/fixture', '--thinking', 'off'], {
    cwd, env, timeout: 30000, killSignal: 'SIGKILL', signal: t.signal,
  });
  const { promise: exited, resolve } = Promise.withResolvers<void>();
  child.once('close', () => resolve());
  child.on('error', error => { failure ??= error; });
  child.stdin.on('error', error => { failure ??= error; });
  createInterface({ input: child.stderr }).on('line', line => {
    if (line.includes('Failed to load extension')) {
      failure ??= new Error(line);
      child.stdin.end();
    }
  });
  const send = (frame: RpcCommand | RpcExtensionUIResponse) => child.stdin.write(JSON.stringify(frame) + '\n');
  let dialogs = 0;
  let step = 0;
  let notice: string | undefined;
  try {
    for await (const line of createInterface({ input: child.stdout })) {
      const frame: Record<string, unknown> = JSON.parse(line);
      if (frame.type === 'extension_error' || frame.success === false || frame.status === 'error' || frame.notifyType === 'error') {
        throw failure ?? new Error(`OMP failure: ${line.slice(0, 400)}`);
      }
      if (frame.type === 'ready') send({ type: 'prompt', ...prompts[step] });
      if (frame.type === 'extension_ui_request') {
        if (frame.method === 'select') {
          assert.equal(step, 0);
          assert.ok(dialogs < 2 && frame.approval === true, 'unexpected dialog');
          assert.equal(frame.toolCallId, `call_probe_${dialogs}`);
          const value = dialogs++ === 0 ? 'Approve' : 'Deny';
          assert.ok(typeof frame.id === 'string' && Array.isArray(frame.options) && frame.options.includes(value));
          send({ type: 'extension_ui_response', id: frame.id, value });
        } else if (frame.method === 'notify') {
          assert.ok(typeof frame.message === 'string');
          assert.doesNotMatch(frame.message, /printf|probeFirst|probeSecond|first-marker|second-marker/);
          if (frame.message.startsWith('omp-auto:')) {
            assert.equal(notice, undefined, 'duplicate shadow notification');
            notice = frame.message;
          }
        } else {
          assert.ok(!['confirm', 'input', 'editor', 'ask', 'form'].includes(String(frame.method)), 'extra dialog');
        }
      }
      // A synchronous local prompt completes in its response, without a prompt_result.
      const local = frame.type === 'response' && frame.command === 'prompt' && frame.data &&
        typeof frame.data === 'object' && 'agentInvoked' in frame.data && frame.data.agentInvoked === false;
      if (frame.type !== 'prompt_result' && !local) continue;
      assert.equal(frame.id, prompts[step].id);
      if (!local) assert.equal(frame.status, 'completed');
      if (step === 0) {
        assert.equal(dialogs, 2);
        assert.equal(requests, 3);
      } else if (frame.id === 'reset') {
        assert.equal(notice, 'omp-auto: reset');
      } else {
        assert.ok(notice && notice.startsWith('omp-auto: shadow'), `missing shadow status: ${notice}`);
        assert.match(notice, frame.id === 'status' ? /\bcalls=2 requests=2 approved=1 denied=1\b/
          : /\bcalls=0 requests=0 approved=0 denied=0\b/);
      }
      notice = undefined;
      if (++step === prompts.length) child.stdin.end();
      else send({ type: 'prompt', ...prompts[step] });
    }
  } finally {
    if (!child.stdin.writableEnded) child.kill();
    await exited;
  }
  if (failure) throw failure;
  assert.equal(child.exitCode, 0, JSON.stringify({ signal: child.signalCode, step, dialogs, requests }));
  assert.equal(step, prompts.length);
  assert.equal(requests, 3, 'status and reset must stay local');
  assert.equal(readFileSync(join(cwd, 'first-marker.txt'), 'utf8'), 'probeFirst');
  assert.equal(existsSync(join(cwd, 'second-marker.txt')), false);
});
