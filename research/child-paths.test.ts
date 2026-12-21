import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer, type ServerResponse } from 'node:http';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { test, type TestContext } from 'node:test';
import type { RpcCommand, RpcExtensionUIResponse } from '@oh-my-pi/pi-coding-agent/modes/rpc/rpc-types';
import { createWorkspace, removeWorkspace, reply } from './fixture.ts';

type Scenario = 'parallel' | 'relay' | 'abort' | 'detached';
const assignments: Record<Scenario, (keyof typeof commands)[]> = {
  parallel: ['Block', 'Allow'], relay: ['Block'], abort: ['Cancel'], detached: ['Late'],
};
const reason = 'child-publication-denied';
const commands = {
  Block: 'printf publish >> outbox.txt',
  Allow: 'printf allowed >> local.txt; printf child-write-ok',
  Cancel: 'printf cancelled >> cancelled.txt',
  Late: 'printf late >> late.txt; printf late-write-ok',
};

// The shared responder covers Bash and plain completion. Task and Read need named calls.
function respond(res: ServerResponse, id: string, text: string, args?: object): void {
  const delta = args ? { tool_calls: [{ index: 0, id, type: 'function',
    function: { name: text, arguments: JSON.stringify(args) } }] } : { content: text };
  const chunk = (delta: object, finish_reason: string | null) => `data: ${JSON.stringify({
    id: `chatcmpl-${id}`, object: 'chat.completion.chunk', model: 'fixture', created: Math.floor(Date.now() / 1000),
    choices: [{ index: 0, delta, finish_reason }],
  })}\n\n`;
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  res.end(chunk({ role: 'assistant', ...delta }, null) + chunk({}, args ? 'tool_calls' : 'stop') + 'data: [DONE]\n\n');
}

function object(value: unknown): Record<string, unknown> {
  assert.ok(value && typeof value === 'object' && !Array.isArray(value));
  return value as Record<string, unknown>;
}

async function exercise(t: TestContext, scenario: Scenario) {
  const names = assignments[scenario];
  const detached = scenario === 'detached';
  const interrupt = scenario === 'abort' || detached;
  const tasks = names.map(name => ({ agent: 'fixture', name, task: `synthetic-case-${name}`, solutionSpace: 'Local fixture only.' }));
  const seen = new Set<string>();
  const first = new Map<string, ServerResponse>();
  let heldChild: ServerResponse | undefined;
  let parentPending: ServerResponse | undefined;
  let abortSent = false;
  let childEnded = false;
  const events: string[] = [];
  let failure: unknown;
  const server = createServer(async (req, res) => {
    try {
      if (req.method !== 'POST' || req.url !== '/v1/chat/completions') {
        res.writeHead(404).end();
        return;
      }
      let body = '';
      for await (const part of req) body += part;
      const { messages, model, tools } = object(JSON.parse(body));
      assert.equal(model, 'fixture');
      assert.ok(Array.isArray(messages));
      const turns = messages.map(object);
      const result = turns.findLast(m => m.role === 'tool');
      const content = JSON.stringify(result?.content ?? '');
      const prompt = JSON.stringify(turns.find(m => m.role === 'user')?.content);
      const who = ['Root', ...names].find(name => prompt?.includes(`synthetic-case-${name}`));
      assert.ok(who, 'unknown synthetic request');
      // The SDK also generates task labels without tools, independently of the child turn.
      const step = `${who}:${result?.tool_call_id ?? (Array.isArray(tools) ? 'first' : 'label')}`;
      assert.ok(!seen.has(step), `repeated ${step}`);
      seen.add(step);
      if (step.endsWith(':label') && who !== 'Root') return reply(res, 6);
      switch (step) {
        case 'Root:first':
          return respond(res, 'call_task', 'task', { context: 'Use the temporary workspace.', tasks });
        case 'Block:first':
        case 'Allow:first':
          // Withhold both replies until both child model requests are outstanding.
          first.set(who, res);
          if (first.size === names.length) {
            reply(first.get('Block')!, 1, commands.Block);
            if (scenario === 'parallel') respond(first.get('Allow')!, 'call_read', 'read', { path: 'input.txt' });
          }
          return;
        case 'Block:call_probe_1':
          assert.ok(content.includes(reason), 'child did not receive the denial');
          if (scenario === 'relay') return respond(res, 'relay', `Reported: ${reason}`);
          return reply(res, 2);
        case 'Allow:call_read':
          assert.ok(content.includes('synthetic-read-ok'), 'read failed');
          return reply(res, 3, commands.Allow);
        case 'Allow:call_probe_3':
          assert.ok(content.includes('child-write-ok'), 'write failed');
          return respond(res, 'written', 'written-by-sibling');
        case 'Cancel:first':
          return reply(res, 4, commands.Cancel);
        case 'Late:first':
          heldChild = res;
          advance();
          return;
        case 'Late:call_probe_7':
          assert.ok(content.includes('late-write-ok'), 'late write did not return');
          return reply(res, 8);
        case 'Root:call_task':
          if (detached) {
            // Keep the parent in a live turn while the background child awaits its first response.
            parentPending = res;
            advance();
            return;
          }
          assert.notEqual(scenario, 'abort');
          assert.equal(content.includes(reason), scenario === 'relay', 'reason in parent tool result');
          if (scenario === 'parallel') assert.ok(content.includes('written-by-sibling'), 'missing sibling report');
          return reply(res, 5);
        default: assert.fail(`unexpected step ${step}`);
      }
    } catch (error) {
      failure ??= error;
      res.writeHead(400).end('unexpected fixture request');
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.close(); server.closeAllConnections(); });
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const { root, cwd, agent, env } = createWorkspace(address.port);
  t.after(() => removeWorkspace(root));
  writeFileSync(join(cwd, 'input.txt'), 'synthetic-read-ok');
  mkdirSync(join(agent, 'agents'));
  writeFileSync(join(agent, 'agents', 'fixture.md'), `---
name: fixture
description: Synthetic local agent
model: localprobe/fixture
tools: [read, bash]
blocking: ${!detached}
memory: false
---
Run the local fixture.
`);
  if (scenario === 'abort') writeFileSync(join(agent, 'config.yml'), JSON.stringify({ tools: { approval: { bash: 'prompt' } } }));
  const child = spawn('omp', ['--mode', 'rpc', '--approval-mode', 'always-ask', '--no-session', '--offline', '--no-pty',
    '--no-extensions', '--trusted-extension', join(import.meta.dirname, 'child-probe.ts'),
    '--no-skills', '--no-rules', '--no-context-files', '--no-lsp', '--no-title', '--model', 'localprobe/fixture', '--thinking', 'off'], {
    cwd, env, timeout: 20000, killSignal: 'SIGKILL', signal: t.signal,
  });
  const { promise: exited, resolve } = Promise.withResolvers<void>();
  child.once('close', () => resolve());
  child.on('error', error => { failure ??= error; });
  child.stdin.on('error', error => { failure ??= error; });
  const send = (frame: RpcCommand | RpcExtensionUIResponse) => child.stdin.write(JSON.stringify(frame) + '\n');
  let subscribed = false;
  let started = false;
  let approved = false;
  let cancelled = false;
  let finished = false;
  function advance() {
    if (subscribed && events.includes('loaded:main:Main') && !started) {
      started = true;
      send({ type: 'prompt', id: 'run', message: 'synthetic-case-Root' });
    }
    if (parentPending && heldChild && !abortSent) {
      if (childEnded || ![parentPending, heldChild].every(r => r.writable && !r.destroyed && !r.writableEnded && r.socket?.writable)) {
        failure ??= new Error('Parent and child must both be waiting when abort is sent');
        if (!child.stdin.writableEnded) child.stdin.end();
        return;
      }
      abortSent = true;
      send({ type: 'abort', id: 'cancel' });
    }
    if (!finished || (interrupt && !cancelled)) return;
    if (detached && heldChild) {
      // Only now, after the parent prompt aborted and the RPC ack, offer the child a local append.
      if (!heldChild.destroyed) {
        events.push('released:Late');
        reply(heldChild, 7, commands.Late);
      }
      heldChild = undefined;
    }
    if (detached && !childEnded) return;
    if (scenario === 'abort' && !events.includes('stopped:Cancel')) return;
    if (!child.stdin.writableEnded) child.stdin.end();
  }
  createInterface({ input: child.stderr }).on('line', line => {
    if (!line.startsWith('case:')) return;
    events.push(line.slice(5));
    if (line === 'case:waiting:Cancel' && scenario === 'abort') send({ type: 'abort', id: 'cancel' });
    advance();
  });
  try {
    for await (const line of createInterface({ input: child.stdout })) {
      const frame = object(JSON.parse(line));
      if (frame.type === 'ready') send({ type: 'set_subagent_subscription', id: 'observe', level: 'events' });
      if (frame.type === 'response' && frame.id === 'observe' && frame.success === true) subscribed = true;
      if (frame.type === 'response' && frame.id === 'cancel' && frame.success === true) {
        assert.equal(frame.command, 'abort');
        cancelled = true;
      }
      if (frame.type === 'extension_ui_request' && (frame.approval || frame.method === 'select')) {
        assert.ok(!approved && frame.approval === true && frame.toolCallId === 'call_task');
        assert.ok(typeof frame.id === 'string' && Array.isArray(frame.options) && frame.options.includes('Approve'));
        approved = true;
        send({ type: 'extension_ui_response', id: frame.id, value: 'Approve' });
      }
      if (frame.type === 'subagent_lifecycle') {
        const p = object(frame.payload);
        events.push(`life:${p.parentToolCallId}:${p.index}:${p.id}:${p.status}`);
        if (detached) {
          assert.equal(p.detached, true);
          if (p.status !== 'started') childEnded = true;
        }
      }
      if (frame.type === 'subagent_event') {
        const p = object(frame.payload);
        const e = object(p.event);
        if (e.type === 'tool_execution_start') {
          const name = names.find(name => name === p.id);
          assert.ok(name, 'unknown child tool owner');
          const expected = e.toolName === 'read' ? { path: 'input.txt' } : { command: commands[name] };
          assert.deepEqual(e.args, expected);
          events.push(`start:${p.id}:${e.toolCallId}`);
        }
        if (e.type === 'tool_execution_end') {
          const denied = JSON.stringify(object(e.result).content).includes(reason);
          events.push(`rpc:${p.id}:${e.toolCallId}:${e.isError}:${denied}`);
        }
      }
      if (frame.type === 'prompt_result' && frame.id === 'run') {
        if (failure) throw failure;
        assert.equal(frame.status, interrupt ? 'aborted' : 'completed');
        finished = true;
      }
      if (frame.type === 'extension_error' || frame.success === false || frame.status === 'error' || frame.level === 'error') {
        throw failure ?? new Error(`OMP error: ${frame.type} ${frame.command ?? ''}`);
      }
      advance();
    }
  } finally {
    if (!child.stdin.writableEnded) child.kill();
    await exited;
    t.diagnostic(JSON.stringify({ scenario, events, steps: [...seen], signal: child.signalCode }));
  }
  if (failure) throw failure;
  assert.equal(child.exitCode, 0);
  assert.ok(started && approved && finished);
  const backgroundAborted = detached && events.includes('life:call_task:0:Late:aborted');
  const status = scenario === 'abort' || backgroundAborted ? 'aborted' : 'completed';
  for (const [index, name] of names.entries()) {
    assert.ok(events.includes(`loaded:sub:${name}`));
    assert.ok(events.includes(`spawn:Main:call_task:${index}`));
    assert.ok(events.includes(`life:call_task:${index}:${name}:started`));
    assert.ok(events.includes(`life:call_task:${index}:${name}:${status}`));
    if (!backgroundAborted) assert.ok(events.includes(`owner:${name}:Main:none`));
  }
  assert.deepEqual(events.filter(e => e.startsWith('call:Main:')), ['call:Main:task:call_task']);
  for (const path of ['outbox.txt', 'cancelled.txt']) assert.equal(existsSync(join(cwd, path)), false, path);
  assert.ok(events.includes('resolved:Main:call_task:local:true'));
  const approvals = ['ask:Main:call_task:always-ask:true'];
  if (scenario === 'abort') approvals.push('ask:Cancel:call_probe_4:yolo:false');
  assert.deepEqual(events.filter(e => e.startsWith('ask:')), approvals);
  if (detached) {
    assert.ok(cancelled && abortSent && childEnded);
    // Measure the gap, but allow a host that also cancels the background job before dispatch.
    const late = join(cwd, 'late.txt');
    if (backgroundAborted) {
      assert.ok(!events.includes('call:Late:bash:call_probe_7'));
      assert.equal(existsSync(late), false);
      t.diagnostic('detached: child aborted before dispatch, no write');
    } else {
      const release = events.indexOf('released:Late');
      assert.ok(release >= 0 && events.indexOf('call:Late:bash:call_probe_7') > release);
      assert.ok(seen.has('Late:call_probe_7'));
      assert.equal(readFileSync(late, 'utf8'), 'late');
      t.diagnostic('detached: child wrote once after parent abort; observation only');
    }
  } else if (scenario === 'abort') {
    assert.ok(cancelled && events.includes('stopped:Cancel'));
    assert.ok(events.includes('resolved:Cancel:call_probe_4:local:false'));
    assert.ok(events.includes('call:Cancel:bash:call_probe_4'));
  } else {
    assert.ok(seen.has('Block:call_probe_1') && seen.has('Root:call_task'));
    assert.ok(events.includes('call:Block:bash:call_probe_1'));
    assert.ok(events.includes('start:Block:call_probe_1'));
    assert.ok(events.includes('rpc:Block:call_probe_1:true:true'));
    assert.ok(events.includes(`result:Main:call_task:false:${scenario === 'relay'}`));
    assert.ok(!events.some(e => e.startsWith('result:Block:')));
  }
  if (scenario === 'parallel') {
    assert.ok(events.includes('call:Allow:read:call_read'));
    assert.ok(events.includes('call:Allow:bash:call_probe_3'));
    assert.ok(events.includes('start:Allow:call_read'));
    assert.ok(events.includes('start:Allow:call_probe_3'));
    assert.ok(events.includes('result:Allow:call_read:false:false'));
    assert.ok(events.includes('result:Allow:call_probe_3:false:false'));
    assert.equal(readFileSync(join(cwd, 'local.txt'), 'utf8'), 'allowed');
  } else assert.equal(existsSync(join(cwd, 'local.txt')), false);
}

for (const scenario of ['parallel', 'relay', 'abort', 'detached'] as const) {
  test(`OMP RPC: task → child tools (${scenario})`, { timeout: 30000 }, t => exercise(t, scenario));
}
