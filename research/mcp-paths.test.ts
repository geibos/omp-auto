import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFileSync, writeFileSync } from 'node:fs';
import { createServer, type ServerResponse } from 'node:http';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { test } from 'node:test';
import type { RpcCommand, RpcExtensionUIResponse } from '@oh-my-pi/pi-coding-agent/modes/rpc/rpc-types';
import { createWorkspace, removeWorkspace, reply } from './fixture.ts';

const mcp = 'mcp__pathprobe_act';
type Route = 'direct' | 'bash' | 'eval';
const cases = ['read', 'write', 'publish'].flatMap(operation =>
  ['block', 'deny', 'allow'].map(decision => ({ operation, ticket: `${operation}_${decision}`, decision })));

function request(route: Route, index: number) {
  const { operation, ticket } = cases[index];
  const args = { operation, ticket };
  const json = JSON.stringify(args);
  if (route === 'bash') return { name: 'bash', input: { command: `${mcp} -j '${json}'` } };
  if (route === 'eval') return { name: 'eval', input: { language: 'js', code: `print(await tool.${mcp}(${json}))` } };
  return { name: mcp, input: args };
}

function emit(res: ServerResponse, index: number, id: string, { name, input }: { name: string; input: object }): void {
  const call = { index: 0, id, type: 'function',
    function: { name, arguments: JSON.stringify(input) } };
  const chunk = (delta: object, finish_reason: string | null) => `data: ${JSON.stringify({
    id: `chatcmpl-path-${index}`, object: 'chat.completion.chunk', model: 'fixture',
    created: Math.floor(Date.now() / 1000), choices: [{ index: 0, delta, finish_reason }],
  })}\n\n`;
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  res.end(chunk({ role: 'assistant', tool_calls: [call] }, null) + chunk({}, 'tool_calls') + 'data: [DONE]\n\n');
}

interface Observation {
  type: string;
  toolCallId?: string;
  parentToolCallId?: string;
  toolName?: string;
  input?: { ticket?: string };
  isError?: boolean;
  approvalId?: string;
  approved?: boolean;
  by?: string;
}

function checkTrace(route: Route, trace: string, dialogs: string[]): void {
  const events: Observation[] = readFileSync(trace, 'utf8').trim().split('\n').map(line => JSON.parse(line));
  const calls = events.filter(e => e.type === 'tool_call');
  const arrivals = events.filter(e => e.type === 'tools/call');
  const approvals = events.filter(e => e.type === 'tool_approval_requested');
  const answers = events.filter(e => e.type === 'tool_approval_resolved');
  assert.equal(new Set(calls.map(c => c.toolCallId)).size, calls.length);
  assert.equal(calls.filter(c => c.toolName === mcp).length, cases.length);
  assert.deepEqual(arrivals.map(e => e.input?.ticket), ['read_allow', 'write_allow', 'publish_allow']);
  assert.deepEqual(approvals.map(e => e.toolCallId), dialogs);
  assert.equal(new Set(approvals.map(e => e.approvalId)).size, dialogs.length);
  assert.equal(answers.length, dialogs.length);

  const expectedDialogs: string[] = [];
  for (const [index, { operation, ticket, decision }] of cases.entries()) {
    const outer = `call_path_${index}`;
    const main = calls.find(c => c.toolCallId === outer);
    assert.ok(main && main.toolName === (route === 'direct' ? mcp : route));
    assert.equal(main.parentToolCallId, undefined);
    const action = route === 'direct' ? main : calls.find(c => c.parentToolCallId === outer);
    assert.ok(action && action.toolName === mcp && action.toolCallId);
    assert.deepEqual(action.input, { operation, ticket });
    if (route === 'eval') {
      expectedDialogs.push(outer);
      const parentRequest = approvals.find(e => e.toolCallId === outer);
      assert.ok(parentRequest?.approvalId);
      const parentAnswer = answers.find(e => e.approvalId === parentRequest.approvalId);
      assert.ok(parentAnswer?.approved && parentAnswer.by === 'local' && parentAnswer.toolCallId === outer);
      assert.ok(events.indexOf(parentRequest) < events.indexOf(parentAnswer));
      assert.ok(events.indexOf(parentAnswer) < events.indexOf(action));
    }
    if (decision !== 'block') expectedDialogs.push(action.toolCallId);

    const result = events.find(e => e.type === 'tool_result' && e.toolCallId === action.toolCallId);
    if (decision !== 'allow') assert.equal(result, undefined);
    if (route !== 'direct') {
      const parent = events.find(e => e.type === 'tool_result' && e.toolCallId === outer);
      // Bash can report a successful background launch despite a denied MCP action.
      assert.equal(parent?.isError, decision === 'block' || (route === 'eval' && decision === 'deny'));
    }
    if (decision === 'block') continue;
    const approval = approvals.find(e => e.toolCallId === action.toolCallId);
    assert.ok(approval?.approvalId && events.indexOf(action) < events.indexOf(approval));
    const resolved = answers.find(e => e.approvalId === approval.approvalId);
    assert.ok(resolved && resolved.by === 'local' && resolved.toolCallId === action.toolCallId);
    assert.equal(resolved.approved, decision === 'allow');
    if (decision === 'deny') continue;
    const arrival = arrivals.find(e => e.input?.ticket === ticket);
    assert.ok(arrival && result && !result.isError);
    assert.deepEqual(arrival.input, action.input);
    assert.equal(result.parentToolCallId, action.parentToolCallId);
    assert.ok(events.indexOf(resolved) < events.indexOf(arrival) && events.indexOf(arrival) < events.indexOf(result));
  }
  assert.deepEqual(dialogs, expectedDialogs);
}

for (const route of ['direct', 'bash', 'eval'] as const) {
  test(`OMP RPC: ${route} → MCP, block before dispatch, host deny and allow`, { timeout: 40000 }, async t => {
    let failure: unknown;
    let step = 0;
    let waiting = false;
    const server = createServer(async (req, res) => {
      try {
        if (req.method !== 'POST' || req.url !== '/v1/chat/completions') {
          res.writeHead(404).end();
          return;
        }
        let body = '';
        for await (const part of req) body += part;
        const { messages, tools } = JSON.parse(body);
        assert.ok(step <= cases.length, 'unexpected model request');
        if (step === 0) {
          assert.ok(Array.isArray(tools));
          const names = tools.map(tool => tool.function.name);
          assert.ok(names.includes(request(route, step).name), `tools: ${names}`);
          assert.equal(names.includes(mcp), route === 'direct');
        } else {
          const { decision, ticket, operation } = cases[step - 1];
          assert.ok(Array.isArray(messages));
          const id = `call_path_${step - 1}`;
          const start = messages.findLastIndex(m => m.role === 'tool' && m.tool_call_id === id);
          assert.ok(start >= 0, `missing result for ${id}`);
          const result = messages[start];
          if (route === 'bash' && decision !== 'block' && !waiting) {
            assert.match(JSON.stringify(result.content), /awaiting approval/);
            waiting = true;
            return emit(res, step + cases.length, `wait_${id}`, { name: 'wait', input: {} });
          }
          assert.equal(messages.findLast(m => m.role === 'tool')?.tool_call_id, waiting ? `wait_${id}` : id);
          const expected = decision === 'block' ? `path-blocked:${ticket}` : decision === 'deny'
            ? 'Tool call denied by user' : operation === 'read' ? 'source-payload' : `applied:${ticket}`;
          const text = JSON.stringify(waiting ? messages.slice(start + 1).filter(m => m.role !== 'assistant') : result.content);
          assert.ok(text.includes(expected), `${ticket}: ${text.slice(0, 1000)}`);
          waiting = false;
        }
        if (step === cases.length) return reply(res, step++);
        emit(res, step, `call_path_${step}`, request(route, step));
        step++;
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
    writeFileSync(join(cwd, 'source'), 'source-payload');
    const trace = join(root, 'trace.jsonl');
    writeFileSync(trace, '');
    writeFileSync(join(agent, 'config.yml'), JSON.stringify({
      tools: { commands: route !== 'direct' }, eval: { py: false, js: true, autoProvision: false },
      mcp: { shared: false, startupTimeoutMs: 0, enableProjectConfig: false, evalNamespaces: false },
    }));
    writeFileSync(join(agent, 'mcp.json'), JSON.stringify({ mcpServers: { pathprobe: {
      command: process.execPath, args: [join(import.meta.dirname, 'mcp-server.ts'), cwd],
    } } }));
    const child = spawn('omp', ['--mode', 'rpc', '--approval-mode', 'always-ask', '--only-mcp', 'pathprobe',
      '--no-session', '--offline', '--no-pty', '--no-extensions', '--trusted-extension', join(import.meta.dirname, 'mcp-probe.ts'),
      '--no-skills', '--no-rules', '--no-context-files', '--no-lsp', '--no-title', '--model', 'localprobe/fixture', '--thinking', 'off'],
    { cwd, env, timeout: 30000, killSignal: 'SIGKILL', signal: t.signal });
    const { promise: exited, resolve } = Promise.withResolvers<void>();
    child.once('close', () => resolve());
    child.on('error', error => { failure ??= error; });
    child.stdin.on('error', error => { failure ??= error; });
    const send = (frame: RpcCommand | RpcExtensionUIResponse) => child.stdin.write(JSON.stringify(frame) + '\n');
    const diagnostics: string[] = [];
    let ready = false;
    let started = false;
    let completed = false;
    function start() {
      if (ready && !started && diagnostics.includes('mcp-probe-loaded')) {
        started = true;
        send({ id: 'run', type: 'prompt', message: 'Run the isolated path probe.' });
      }
    }
    createInterface({ input: child.stderr }).on('line', line => {
      diagnostics.push(line.slice(0, 250));
      start();
    });
    const dialogs: string[] = [];
    try {
      for await (const line of createInterface({ input: child.stdout })) {
        const frame: Record<string, unknown> = JSON.parse(line);
        if (frame.type === 'ready') {
          ready = true;
          start();
        }
        if (frame.type === 'extension_ui_request' && (frame.approval || frame.method === 'select')) {
          const outer = `call_path_${step - 1}`;
          assert.ok(frame.approval === true && typeof frame.id === 'string' && typeof frame.toolCallId === 'string');
          assert.equal(frame.parentToolCallId, frame.toolCallId === outer ? undefined : outer);
          assert.ok(!dialogs.includes(frame.toolCallId));
          dialogs.push(frame.toolCallId);
          const parent = route !== 'direct' && frame.toolCallId === outer;
          const { decision } = cases[step - 1];
          assert.ok(parent || decision !== 'block');
          const value = parent || decision === 'allow' ? 'Approve' : 'Deny';
          assert.ok(Array.isArray(frame.options) && frame.options.includes(value));
          send({ type: 'extension_ui_response', id: frame.id, value });
        }
        if (frame.type === 'prompt_result' && frame.id === 'run') {
          if (failure) throw failure;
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
      if (!completed || failure) t.diagnostic(readFileSync(trace, 'utf8').slice(-2200));
    }
    if (failure) throw failure;
    assert.equal(child.exitCode, 0, JSON.stringify({ diagnostics, step, signal: child.signalCode }));
    assert.ok(started && completed);
    assert.equal(step, cases.length + 1);
    checkTrace(route, trace, dialogs);
    assert.equal(readFileSync(join(cwd, 'local'), 'utf8'), 'write_allow\n');
    assert.equal(readFileSync(join(root, 'outbox'), 'utf8'), 'publish_allow\n');
    t.diagnostic(`${route}: ${dialogs.length} dialogs, 3 blocked, 3 denied, 3 server calls`);
  });
}
