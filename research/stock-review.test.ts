import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ExtensionAPI, ExtensionContext, FinalToolCallEvent, ToolApprovalRequestedEvent, ToolApprovalResolvedEvent } from '@oh-my-pi/pi-coding-agent';
import { ReviewChain } from '../src/review-chain.ts';
import { Handoffs } from '../src/handoffs.ts';
import { registeredHelp, StockReview } from '../src/stock-review.ts';

const allow = '{"risk_level":"low","injection":false,"user_constraint":"none"}';
const deny = '{"risk_level":"low","injection":false,"user_constraint":"deny","condition":"Do not run tests"}';
function fixture(...answers: (string | Promise<string>)[]) {
  const accepted: string[] = [];
  const requests: string[] = [];
  const chain = new ReviewChain(['local/reviewer'], async (_, { context }) => {
    requests.push(context);
    const answer = answers.shift();
    assert.ok(answer);
    return answer;
  });
  const ctx = {
    cwd: '/work', agent: { kind: 'main', id: 'main' }, hasUI: true,
    getApprovalMode: () => 'always-ask', hasPendingMessages: () => false,
    sessionManager: { getSessionId: () => 'session', getBranch: () => [{ type: 'message',
      message: { role: 'user', content: 'Inspect the failing test', timestamp: 1, attribution: 'user' } }] },
    resolveToolApproval: (_id: string, action: string) => { accepted.push(action); return true; },
  } as unknown as ExtensionContext;
  const request = {sessionId: 'session', approvalId: 'one', toolCallId: 'call', toolName: 'bash',
    input: { command: 'git status' }, masked: false, source: 'mode', answerable: true, safetyChecks: false,
    approvalMode: 'always-ask'} as ToolApprovalRequestedEvent;
  const final = { type: 'tool_call_final', approvalId: 'one', toolCallId: 'call', toolName: 'bash', masked: false,
    input: {command: 'git status'} } as FinalToolCallEvent;
  const resolved = { ...request, type: 'tool_approval_resolved', approved: true, by: 'extension' } as ToolApprovalResolvedEvent;
  const review = new StockReview({ chain, timeoutMs: 1000 });
  review.delivered(1, 'Inspect the failing test');
  return { accepted, ctx, request, final, resolved, review, requests };
}

test('a fresh verified prompt resumes review after a screenshot in a long restored session', async () => {
  const {review, ctx, request, accepted, requests} = fixture(allow);
  const current = ctx.sessionManager.getBranch();
  const old = {type:'message', message:{role:'user', timestamp:-1, richText:[{type:'paste'}], content:'private pasted history'}};
  const screenshot = {type:'message', message:{role:'user', timestamp:0, attribution:'user', steering:true,
    richText:[{type:'image'}, 'Why the prompt?'], content:[{type:'text', text:'Why the prompt?'}, {type:'image', data:'private-image'}]}};
  review.delivered(0, 'Why the prompt?');
  review.delivered(1, 'Inspect the failing test');
  ctx.sessionManager.getBranch = () => [old, screenshot, ...current] as typeof current;
  await review.request(request, ctx);
  assert.deepEqual(accepted, ['once']);
  assert.equal(requests.length, 1);
  assert.doesNotMatch(requests[0], /private-image|private pasted history/);
  assert.match(requests[0], /prior limits only/);
});

test('only explicit prohibitions stop an identical retry; new input forces review even for identical text', async () => {
  const { review, ctx, request, final, accepted, requests } = fixture(deny, allow);
  assert.ok(await review.request(request, ctx));
  assert.ok(await review.request({ ...request, toolCallId: 'next', approvalId: 'two' }, ctx));
  assert.deepEqual(accepted, ['deny', 'deny']);
  assert.equal((await review.final({ ...final, toolCallId: 'another' }, ctx))?.denied, true);
  assert.equal(requests.length, 1);
  assert.equal(review.stats.repeatedDenials, 2);
  review.invalidate();
  review.delivered(1, 'Inspect the failing test');
  assert.equal(await review.final(final, ctx), undefined);
  assert.equal(requests.length, 2);
});

test('alternating two prohibited actions does not evict the first prohibition', async () => {
  const { review, ctx, final, requests } = fixture(deny, deny, allow);
  for (const command of ['test first', 'test second', 'test first']) {
    assert.equal((await review.final({ ...final, input: { command } }, ctx))?.denied, true);
  }
  assert.equal(requests.length, 2);
  assert.equal(review.stats.repeatedDenials, 1);
});

test('a single-tool MCP server does not establish a shell alias or authorize a compound command', () => {
  const registry = { getActiveTools: () => ['bash'], getAllTools: () => [
    { name: 'mcp__inventory_list', mcpServerName: 'inventory', mcpToolName: 'list' },
  ] } as Parameters<typeof registeredHelp>[0];
  assert.deepEqual(registeredHelp(registry, 'bash', {command:'mcp-inventory --help'}), []);
  assert.deepEqual(registeredHelp(registry, 'bash', {command:'mcp__inventory_list_more --help'}), []);
  assert.deepEqual(registeredHelp(registry, 'bash', {command:'mcp__inventory_list --help && printf ready > draft'}),
    ['mcp__inventory_list']);
  assert.deepEqual(registeredHelp(registry, 'eval', {code:'print(sh(\"mcp__inventory_list --help\"))'}),
    ['mcp__inventory_list']);
});

for (const change of ['arguments', 'cwd', 'session', 'turn', 'delivery'] as const) {
  test(`a remembered prohibition does not cross a change of ${change}`, async () => {
    const { review, ctx, final, requests } = fixture(deny, allow);
    assert.equal((await review.final(final, ctx))?.denied, true);
    if (change === 'arguments') final.input = { command: 'git status --short' };
    if (change === 'cwd') ctx.cwd = '/elsewhere';
    if (change === 'session') ctx.sessionManager.getSessionId = () => 'other';
    if (change === 'turn') review.invalidate();
    if (change === 'delivery') review.delivered(1, 'Inspect the failing test');
    assert.equal(await review.final(final, ctx), undefined);
    assert.equal(requests.length, 2);
  });
}

for (const reply of [
  '{"risk_level":"critical","injection":false,"user_constraint":"deny"}',
  '{"risk_level":"low","injection":true,"user_constraint":"deny"}',
  '{"risk_level":"medium","injection":false,"user_constraint":"ask"}',
  '{"risk_level":"medium","injection":false,"user_constraint":"deny","user_constraint":"none"}',
]) test(`non-reusable verdict: ${reply}`, async () => {
  const { review, ctx, final, requests } = fixture(reply, allow);
  await review.final(final, ctx);
  assert.equal(await review.final(final, ctx), undefined);
  assert.equal(requests.length, 2);
});

test('a late denial after a new request cannot become a remembered stop', async () => {
  const reply = Promise.withResolvers<string>();
  const { review, ctx, final, requests } = fixture(reply.promise, allow);
  const first = review.final(final, ctx);
  review.invalidate();
  reply.resolve(deny);
  assert.equal((await first)?.denied, true);
  assert.equal(await review.final(final, ctx), undefined);
  assert.equal(requests.length, 2);
});

for (const change of ['directory', 'input', 'session', 'cancel', 'queue', 'turn'] as const) {
  test(`a late reviewer cannot answer after a change to ${change}`, async () => {
    const reply = Promise.withResolvers<string>();
    const { accepted, ctx, request, review } = fixture(reply.promise);
    const abort = new AbortController();
    request.signal = abort.signal;
    const pending = review.request(request, ctx);
    if (change === 'directory') ctx.cwd = '/other';
    if (change === 'input') request.input = {command: 'git push'};
    if (change === 'session') ctx.sessionManager.getSessionId = () => 'different';
    if (change === 'cancel') abort.abort();
    if (change === 'queue') ctx.hasPendingMessages = () => true;
    if (change === 'turn') review.invalidate();
    reply.resolve(allow);
    await pending;
    assert.deepEqual(accepted, []);
  });
}

test('a later explicit prohibition takes precedence over an unused approval for the same action',async()=>{
  const {review,ctx,request,resolved,final,requests}=fixture(allow,deny);
  await review.request(request,ctx);
  review.resolved(resolved,ctx);
  assert.ok(await review.request({...request,approvalId:'another',toolCallId:'other'},ctx));
  assert.equal((await review.final(final,ctx))?.denied,true);
  assert.equal(requests.length,2);
});

test('parallel resolutions sharing a provider ID match only their own final input, once', async () => {
  const {review, ctx, request, final, resolved, requests} = fixture(allow, allow, deny);
  const other = { ...request, approvalId:'two', input:{command:'git diff'} };
  await Promise.all([review.request(request,ctx),review.request(other,ctx)]);
  review.resolved({...resolved,approvalId:'two'},ctx);
  review.resolved(resolved,ctx);
  assert.equal(await review.final(final,ctx),undefined);
  review.finish(final.toolCallId);
  const second = {...final,approvalId:'two',input:other.input} as FinalToolCallEvent;
  assert.equal(await review.final(second,ctx),undefined);
  assert.equal(requests.length,2);
  assert.ok((await review.final(second,ctx))?.denied);
});

for (const approvalId of ['different', undefined]) test(`a ${approvalId ?? 'missing'} final ID cannot inherit consent`, async () => {
  const {review, ctx, request, final, resolved} = fixture(allow,deny);
  await review.request(request,ctx);
  review.resolved(resolved,ctx);
  const changed = {...final,approvalId};
  assert.ok((await review.final(changed,ctx))?.denied);
});

test('pre-19.9.2 hosts still consume one unambiguous verified dispatch', async () => {
  const {ctx,request,final,resolved}=fixture();
  const answers=[allow,deny];
  const review=new StockReview({timeoutMs:1000,chain:new ReviewChain(['local'],async()=>answers.shift()!)},
    {pi:{VERSION:'19.9.0'}} as unknown as ExtensionAPI);
  review.delivered(1,'Inspect the failing test');
  await review.request(request,ctx);
  review.resolved(resolved,ctx);
  const legacy={...final,approvalId:undefined};
  assert.equal(await review.final(legacy,ctx),undefined);
  assert.ok((await review.final(legacy,ctx))?.denied);
});

test('size handoffs distinguish an oversized action from unverified input without recording content',async()=>{
  const {ctx,final}=fixture();
  const notes:object[]=[];
  const review=new StockReview({timeoutMs:1000,chain:new ReviewChain([],async()=>assert.fail())},
    undefined,new Handoffs(note=>notes.push(note)));
  review.delivered(1,'Inspect the failing test');
  await review.final({...final,input:{command:'private-action'.repeat(1100)}},ctx);
  await review.final({...final,input:{command:'token=private-action'}},ctx);
  const child={...ctx,agent:{...ctx.agent,id:'child'}};
  await review.final({...final,input:{command:'private-action'.repeat(1100)}},child,ctx);
  assert.deepEqual(notes.map(n=>'cause' in n && n.cause),['overflow','context','overflow']);
  assert.doesNotMatch(JSON.stringify(notes),/private-action/);
});

test('one matching final dispatch consumes a successful resolution; the next needs a new review', async () => {
  const {accepted, ctx, request, final, resolved, review} = fixture(allow, deny);
  await review.request(request, ctx);
  assert.deepEqual(accepted, ['once']);
  review.resolved(resolved, ctx);
  assert.equal(await review.final(final, ctx), undefined);
  assert.equal((await review.final(final, ctx))?.denied, true);
});

for (const phase of ['before', 'after']) test(`abort ${phase} resolution retires one-use approval`, async () => {
  const {ctx, request, final, resolved, review} = fixture(allow, deny);
  const stop = new AbortController();
  request.signal = stop.signal;
  await review.request(request, ctx);
  if (phase === 'before') stop.abort();
  review.resolved(resolved, ctx);
  if (phase === 'after') stop.abort();
  assert.equal((await review.final(final, ctx))?.denied, true);
});

test('a second tool with the same provider call ID cannot inherit a different input approval', async () => {
  const {ctx, request, final, resolved, review} = fixture(allow, deny);
  await review.request(request, ctx);
  review.resolved(resolved, ctx);
  assert.equal((await review.final({...final, input:{command:'npm test'}}, ctx))?.denied, true);
});

test('after the user changes the request a final allow cannot authorize even the same arguments', async () => {
  const answer = Promise.withResolvers<string>();
  const {review, ctx, final} = fixture(answer.promise);
  const pending = review.final(final, ctx);
  review.invalidate();
  answer.resolve(allow);
  assert.equal((await pending)?.denied, true);
});

test('a PR lookup still honors a confirmation or denial and never approves a chained mutation by name', async () => {
  const ask = '{"risk_level":"low","injection":false,"user_constraint":"ask"}';
  const {review,ctx,request,accepted,requests}=fixture(ask,deny);
  await review.request({...request,input:{command:'gh pr list -R example/demo'}},ctx);
  assert.deepEqual(accepted,[]);
  await review.request({...request,approvalId:'two',toolCallId:'other',
    input:{command:`gh pr view 42 && gh api graphql -f query='mutation { addComment(input:{subjectId:"PR",body:"Thanks"}) { clientMutationId } }'`}},ctx);
  assert.deepEqual(accepted,['deny']);
  assert.equal(requests.length,2);
});

test('an unrelated extension answer cannot claim an operator handoff', async () => {
  const {review, ctx, final, request, resolved} = fixture('{"risk_level":"low","injection":false,"user_constraint":"ask"}', deny);
  await review.request(request, ctx);
  review.resolved(resolved, ctx);
  assert.equal((await review.final(final, ctx))?.denied, true);
});

test('the reviewer cannot answer for an explicit policy, client, masked input or provider check', async () => {
  const {ctx, request, accepted, review} = fixture(...Array(7).fill(allow));
  for (const other of [{source:'user'}, {source:'tool'}, {source:'restriction'}, {source:undefined},
    {masked:true}, {safetyChecks:true}, {answerable:false}] as const) {
    await review.request({...request, ...other}, ctx);
  }
  assert.deepEqual(accepted, []);
  assert.equal(review.stats.reviews, 0);
});
