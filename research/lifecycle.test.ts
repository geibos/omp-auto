import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ExtensionAPI } from '@oh-my-pi/pi-coding-agent';
import auto, { type ApprovalReviewer } from '../src/auto.ts';
import { assessment, referenceTriage as triage } from '../src/review-policy.ts';

// Deliver a late positive reply even if the UI ignored cancellation.
function gate(capabilities: object = {}) {
  const handlers = new Map<string, (event: unknown, ctx: unknown) => Promise<{ block?: boolean } | undefined>>();
  const response = Promise.withResolvers<string>();
  let notice = '';
  const ctx = { agent: { kind: 'main', id: 'main' }, cwd: '/workspace', hasUI: true, hasPendingMessages: () => false,
    getApprovalMode: () => 'always-ask',
    sessionManager: { getSessionId: () => 'one', getBranch: (): object[] => [] },
    ui: { approve: () => response.promise, notify(message: string) { notice = message; }, setStatus() {} } };
  type Command = { handler(args: string, context: typeof ctx): Promise<void> };
  const commands = new Map<string, Command>();
  auto({ ...capabilities, on: handlers.set.bind(handlers), registerCommand: commands.set.bind(commands) } as unknown as ExtensionAPI);
  const call = { toolCallId: 'id', toolName: 'bash', input: { command: 'rm draft' } };
  const emit = (type: string, event: unknown = {}) => handlers.get(type)!(event, ctx);
  const status = async () => {
    notice = '';
    await commands.get('omp-auto')!.handler('', ctx);
    return notice;
  };
  return { response, ctx, call, emit, status };
}

function reviewerGate() {
  const registered: ApprovalReviewer[] = [];
  const fixture = gate({ supportsFinalToolCall: true, supportsAutoReview: true,
    registerApprovalReviewer(handler: ApprovalReviewer) { registered.push(handler); } });
  assert.equal(registered.length, 1);
  return { ...fixture, review: registered[0] };
}

const policyCount = (n: number) => new RegExp(`^(?:Extension policy reviews|Проверки политики расширения): ${n}$`, 'm');
const request = () => ({ context: 'private context', routes: ['private primary', 'private backup'],
  signal: new AbortController().signal, expiresAt: performance.now() + 60000 });

test('the registered policy counts one review across fallback and both passes, independently of host decisions', async () => {
  const { review, emit, status } = reviewerGate();
  const calls: [string, string][] = [];
  const result = await review({ ...request(), async complete(route, system) {
    calls.push([route, system]);
    if (route === 'private primary') throw new Error('private provider failure');
    return '{"injection":false,"risk_level":"high","user_authorization":"low","rationale":"private evidence"}';
  } });
  assert.deepEqual(calls, [['private primary', triage], ['private backup', triage], ['private backup', assessment]]);
  assert.equal(result.outcome, 'deny');
  assert.equal(result.model, 'private backup');
  assert.match(await status(), policyCount(1));
  await emit('tool_approval_resolved', { sessionId: 'one', review: { decision: 'deny', via: 'model' } });
  const report = await status();
  assert.match(report, policyCount(1));
  assert.match(report, /deny\/model=1/);
  assert.doesNotMatch(report, /private/);
});

test('a compatible host keeps its two-pass refusal when authorization is unknown', async () => {
  const { review } = reviewerGate();
  const systems: string[] = [];
  const result = await review({ ...request(), async complete(_route, system) {
    systems.push(system);
    return '{"risk_level":"high","user_authorization":"unknown","user_constraint":"none","injection":false}';
  } });
  assert.equal(result.outcome, 'deny');
  assert.deepEqual(systems, [triage, assessment]);
});

test('host cancellation reaches the pending attempt without retrying or counting a late allow', async () => {
  const { review, status } = reviewerGate();
  const control = new AbortController();
  const held = Promise.withResolvers<string>();
  const attempts: AbortSignal[] = [];
  const pending = review({ ...request(), signal: control.signal, complete(_route, _system, signal) {
    attempts.push(signal);
    return held.promise;
  } });
  const reason = new Error('operator cancelled');
  control.abort(reason);
  held.resolve('{"injection":false,"risk_level":"low"}');
  await assert.rejects(pending, error => error === reason);
  assert.equal(attempts.length, 1);
  assert.ok(attempts[0].aborted);
  assert.match(await status(), policyCount(0));
});

test('an expired host deadline asks without contacting a provider', async () => {
  const { review } = reviewerGate();
  let calls = 0;
  const result = await review({ ...request(), expiresAt: 0, async complete() {
    calls++;
    return '{"injection":false,"risk_level":"low"}';
  } });
  assert.equal(result.outcome, 'ask');
  assert.equal(result.source, 'timeout');
  assert.equal(calls, 0);
});

for (const boundary of ['session_start', 'session_switch', 'session_tree', 'session_branch', 'session_clear', 'session_shutdown']) {
  test(`completed and pending policy reviews do not cross ${boundary}`, async () => {
    const { review, emit, status } = reviewerGate();
    const low = '{"injection":false,"risk_level":"low"}';
    await review({ ...request(), complete: async () => low });
    const held = Promise.withResolvers<string>();
    const attempts: AbortSignal[] = [];
    const pending = review({ ...request(), complete(_route, _system, signal) {
      attempts.push(signal);
      return held.promise;
    } });
    assert.match(await status(), policyCount(1));
    const cancelled = assert.rejects(pending, /session changed/i);
    await emit(boundary);
    assert.ok(attempts[0].aborted);
    held.resolve(low);
    await cancelled;
    assert.equal(attempts.length, 1);
    assert.match(await status(), policyCount(0));
  });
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

test('stock: steering between approval and dispatch expires old work without a second prompt', async () => {
  const { ctx, emit, response } = gate({ supportsFinalToolCall:true, pi:{settings:{
    grantAuthority:()=>({getGlobalSettings:()=>({ompAuto:{mode:'auto'}})}),
  }}});
  let prompts = 0;
  ctx.ui.approve = () => { prompts++; return response.promise; };
  response.resolve('once');
  await emit('session_start',{type:'session_start'});
  const text = 'What is the PR status?';
  await emit('input',{source:'interactive',text});
  const message = {role:'user',attribution:'user',content:text,timestamp:1};
  ctx.sessionManager.getBranch = () => [{type:'message',message}];
  await emit('message_start',{message});
  const approval = {sessionId:'one',approvalId:'pr',toolName:'bash',toolCallId:'bash',input:{command:'gh pr view 12'},
    source:'mode',answerable:true,masked:false,safetyChecks:false};
  await emit('tool_approval_requested',approval);
  await emit('input',{source:'interactive',text:'Stop.'});
  await emit('tool_approval_resolved',{...approval,approved:true,by:'local'});
  ctx.hasPendingMessages = () => true;
  await emit('message_start',{message:{...message,synthetic:true}});
  for(const [name,input] of [['bash',{command:'gh pr view 12'}],['todo',{op:'init',items:['Review']}]] as const) {
    const result = await emit('tool_call_final',{toolName:name,toolCallId:name,input,masked:false});
    assert.equal(result?.block,true);
  }
  assert.equal(prompts,0);
  ctx.hasPendingMessages = () => false;
  ctx.sessionManager.getBranch = () => [];
  await emit('message_start',{message:{role:'user',attribution:'user',content:'Stop.',timestamp:2}});
  await emit('tool_call_final',{toolName:'read',toolCallId:'next',input:{path:'a'},masked:false});
  assert.equal(prompts,1,'missing evidence in the new turn must still ask');
});

test('superseding an unverified turn also stops late approvals without another question', async () => {
  const {ctx,emit}=gate({supportsFinalToolCall:true,pi:{settings:{
    grantAuthority:()=>({getGlobalSettings:()=>({ompAuto:{mode:'auto'}})}),
  }}});
  ctx.ui.approve=()=>assert.fail('unexpected second dialog');
  await emit('session_start',{type:'session_start'});
  await emit('message_start',{message:{role:'user',content:'Expanded template',timestamp:1}});
  const event={toolName:'bash',toolCallId:'previous',input:{command:'gh pr list'},masked:false};
  await emit('tool_approval_resolved',{...event,sessionId:'one',approvalId:'old',by:'extension',approved:true});
  await emit('input',{source:'rpc',text:'Change direction.'});
  assert.equal((await emit('tool_call_final',event))?.block,true);
});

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

test('an attachment cannot make a delivered local prohibition disappear', async t => {
  const previous = process.env.OMP_AUTO_CONTEXT;
  t.after(() => {
    if (previous === undefined) delete process.env.OMP_AUTO_CONTEXT;
    else process.env.OMP_AUTO_CONTEXT = previous;
  });
  process.env.OMP_AUTO_CONTEXT = 'enforce';
  const { emit } = gate();
  const text = 'Do not write files.';
  await emit('input', { text, source: 'rpc' });
  await emit('message_start', { message: { role: 'user', content: [{type:'text', text}, {type:'image'}] } });
  assert.equal((await emit('tool_call', {toolName:'write', input:{path:'report.txt'}}))?.block, true);
});
for (const key of ['OMP_AUTO_RULES', 'OMP_AUTO_CONTEXT']) test(`invalid ${key} blocks rather than silently falling back`, async t => {
  const previous = process.env[key];
  t.after(() => {
    if (previous === undefined) delete process.env[key];
    else process.env[key] = previous;
  });
  process.env[key] = key === 'OMP_AUTO_RULES' ? '{"allow":["bash"]}' : 'enforc';
  const compatible = { supportsFinalToolCall: true, supportsAutoReview: true,
    registerApprovalReviewer() { assert.fail('invalid configuration must not install a reviewer'); } };
  for (const host of [{}, compatible]) {
    const { emit } = gate(host);
    assert.equal((await emit('tool_call', { toolName: 'read', input: { path: 'test' } }))?.block, true);
  }
});

test('a concurrent critical operation cannot borrow approval', async () => {
  const { call, emit, response } = gate();
  const pending = emit('tool_call', call);
  assert.equal((await emit('tool_call', { ...call, toolCallId: 'other' }))?.block, true);
  response.resolve('once');
  assert.equal(await pending, undefined);
});
