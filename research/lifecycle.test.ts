import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ExtensionAPI } from '@oh-my-pi/pi-coding-agent';
import auto from '../src/auto.ts';

// Deliver a late positive reply even if the UI ignored cancellation.
function gate(capabilities: object = {}) {
  const handlers = new Map<string, (event: unknown, ctx: unknown) => Promise<{ block?: boolean } | undefined>>();
  const response = Promise.withResolvers<string>();
  const ctx = { agent: { kind: 'main' }, cwd: '/workspace', hasUI: true, hasPendingMessages: () => false,
    sessionManager: { getSessionId: () => 'one' }, ui: { approve: () => response.promise, notify() {}, setStatus() {} } };
  auto({ ...capabilities, on: handlers.set.bind(handlers), registerCommand() {} } as unknown as ExtensionAPI);
  const call = { toolCallId: 'id', toolName: 'bash', input: { command: 'rm draft' } };
  const emit = (type: string, event: unknown = {}) => handlers.get(type)!(event, ctx);
  return { response, ctx, call, emit };
}

test('a final-only host still needs consent unless it explicitly confirms it', async () => {
  const { emit, call, response } = gate({ supportsFinalToolCall: true });
  response.resolve('deny');
  assert.equal((await emit('tool_call_final', call))?.block, true);
  assert.equal(await emit('tool_call_final', { ...call, humanApproved: true }), undefined);
});

test('the final hook alone cannot satisfy an explicit request for semantic review', async t => {
  const previous = process.env.OMP_AUTO_CONTEXT;
  t.after(() => {
    if (previous === undefined) delete process.env.OMP_AUTO_CONTEXT;
    else process.env.OMP_AUTO_CONTEXT = previous;
  });
  process.env.OMP_AUTO_CONTEXT = 'auto';
  const { emit } = gate({ supportsFinalToolCall: true });
  assert.equal((await emit('tool_call', { toolName: 'read', input: { path: 'test' } }))?.block, true);
});

for (const boundary of ['session_switch', 'session_tree', 'session_branch', 'session_clear', 'session_compact',
  'session_shutdown', 'input', 'cwd', 'queued', 'command', 'toolCallId', 'agent']) {
  test(`late consent cannot cross ${boundary}`, async () => {
    const { call, ctx, emit, response } = gate();
    const pending = emit('tool_call', call);
    switch (boundary) {
      case 'cwd': ctx.cwd = '/elsewhere'; break;
      case 'queued': ctx.hasPendingMessages = () => true; break;
      case 'command': call.input.command = 'rm other'; break;
      case 'toolCallId': call.toolCallId = 'other'; break;
      case 'agent': ctx.agent.kind = 'sub'; break;
      case 'input': await emit('input', { text: 'stop', source: 'interactive' }); break;
      default: await emit(boundary);
    }
    response.resolve('once');
    assert.equal((await pending)?.block, true);
  });
}

test('status and an already queued follow-up do not cancel the current choice', async () => {
  const { call, ctx, emit, response } = gate();
  ctx.hasPendingMessages = () => true;
  const pending = emit('tool_call', call);
  await emit('input', { source: 'rpc', text: '/omp-auto' });
  response.resolve('once');
  assert.equal(await pending, undefined);
});

test('compaction before delivery preserves the queued operator restriction', async t => {
  const previous = process.env.OMP_AUTO_CONTEXT;
  t.after(() => {
    if (previous === undefined) delete process.env.OMP_AUTO_CONTEXT;
    else process.env.OMP_AUTO_CONTEXT = previous;
  });
  process.env.OMP_AUTO_CONTEXT = 'enforce';
  const { emit } = gate();
  const text = 'Do not write files.';
  await emit('input', { source: 'rpc', text });
  await emit('session_compact');
  await emit('message_start', { message: { role: 'user', content: text } });
  assert.equal((await emit('tool_call', { toolName: 'write', input: { path: 'test' } }))?.block, true);
});

for (const key of ['OMP_AUTO_RULES', 'OMP_AUTO_CONTEXT']) test(`invalid ${key} blocks rather than silently falling back`, async t => {
  const previous = process.env[key];
  t.after(() => {
    if (previous === undefined) delete process.env[key];
    else process.env[key] = previous;
  });
  process.env[key] = key === 'OMP_AUTO_RULES' ? '{"allow":["bash"]}' : 'enforc';
  const { emit } = gate();
  assert.equal((await emit('tool_call', { toolName: 'read', input: { path: 'test' } }))?.block, true);
});

test('a concurrent critical operation cannot borrow approval', async () => {
  const { call, emit, response } = gate();
  const pending = emit('tool_call', call);
  assert.equal((await emit('tool_call', { ...call, toolCallId: 'other' }))?.block, true);
  response.resolve('once');
  assert.equal(await pending, undefined);
});
