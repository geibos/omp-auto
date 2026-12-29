import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ExtensionContext, FinalToolCallEvent, ToolApprovalRequestedEvent, ToolApprovalResolvedEvent } from '@oh-my-pi/pi-coding-agent';
import { ReviewChain } from '../src/review-chain.ts';
import { StockReview } from '../src/stock-review.ts';

const allow = '{"risk_level":"low","injection":false,"user_constraint":"none"}';
const deny = '{"risk_level":"low","injection":false,"user_constraint":"deny","condition":"Do not run tests"}';
function fixture(...answers: (string | Promise<string>)[]) {
  const accepted: string[] = [];
  const chain = new ReviewChain(['local/reviewer'], async () => {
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
  const final = { type: 'tool_call_final', toolCallId: 'call', toolName: 'bash', masked: false,
    input: {command: 'git status'} } as FinalToolCallEvent;
  const resolved = { ...request, type: 'tool_approval_resolved', approved: true, by: 'extension' } as ToolApprovalResolvedEvent;
  const review = new StockReview({ chain, timeoutMs: 1000 });
  review.delivered(1, 'Inspect the failing test');
  return { accepted, ctx, request, final, resolved, review };
}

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
