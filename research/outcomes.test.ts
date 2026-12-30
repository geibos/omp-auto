import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ExtensionContext, ToolApprovalResolvedEvent, ToolResultEvent } from '@oh-my-pi/pi-coding-agent';
import { Outcomes } from '../src/outcomes.ts';

function context(session = 'session', id = 'Main', kind = 'main'): ExtensionContext {
  return { agent: { kind, id }, sessionManager: { getSessionId: () => session } } as unknown as ExtensionContext;
}

const main = context();
const call = { toolCallId: 'private-call', toolName: 'mcp__private__operation' };
const answer: ToolApprovalResolvedEvent = { ...call, type: 'tool_approval_resolved', sessionId: 'session',
  approvalId: 'private-approval', approved: true, by: 'local', reason: 'private reason' };
const result: ToolResultEvent = { ...call, type: 'tool_result', isError: false, input: { path: '/private/path' },
  content: [{ type: 'text', text: 'private content' }], details: undefined };
const report = (stats: Outcomes) => stats.lines(en => en).join('\n');

test('native answers count once per approval, not per provider ID or tool result', () => {
  const stats = new Outcomes();
  stats.resolved(answer, main);
  stats.resolved(answer, main);
  stats.resolved({ ...answer, approvalId: 'two', approved: false }, main);
  stats.resolved({ ...answer, approvalId: 'three', approved: false }, main);
  stats.resolved({ ...answer, approvalId: 'four', by: 'extension', approved: false }, main);
  stats.result({ ...result, isError: true }, main); // A refusal has no final permit.
  stats.end();
  stats.resolved(answer, main); // A late replay still belongs to the same session.
  assert.match(report(stats), /local: approved=1 denied=2/);
  assert.match(report(stats), /extension: approved=0 denied=1/);
  assert.match(report(stats), /success=0 error=0 pending=0 unknown\/cancelled=0/);
  assert.doesNotMatch(report(stats), /private/);
});

test('a permit needs an exact tool and parent match, even without a broker prompt', () => {
  const stats = new Outcomes();
  stats.permitted(call, main);
  stats.permitted({ ...call, parentToolCallId: 'nested' }, main);
  stats.result({ ...result, toolName: 'bash' }, main);
  stats.result({ ...result, parentToolCallId: 'other' }, main);
  assert.match(report(stats), /success=0 error=0 pending=2/);
  stats.result({ ...result, parentToolCallId: 'nested', isError: true }, main);
  stats.result({ ...result, parentToolCallId: 'nested' }, main);
  stats.result(result, main);
  assert.match(report(stats), /success=1 error=1 pending=0 unknown\/cancelled=0/);
  assert.doesNotMatch(report(stats), /private|nested/);
});

test('a background launch is not proof that a tool completed successfully', () => {
  const stats = new Outcomes();
  for (const [i, state] of ['running', 'cancelled', 'failed', 'completed'].entries()) {
    const event = { ...result, toolCallId: `job-${i}`, toolName: i % 2 ? 'eval' : 'bash',
      details: { async: { state, jobId: 'test-job' } } } as ToolResultEvent;
    stats.permitted(event, main);
    stats.result(event, main);
  }
  assert.match(report(stats), /success=1 error=1 pending=0 unknown\/cancelled=2/);
});
test('a terminal agent end expires unmatched permits once without inventing execution', () => {
  const stats = new Outcomes();
  stats.resolved({ ...answer, by: 'extension' }, main);
  stats.permitted(call, main);
  assert.match(report(stats), /pending=1 unknown\/cancelled=0/);
  stats.end();
  stats.end();
  stats.result(result, main);
  assert.match(report(stats), /extension: approved=1 denied=0/);
  assert.match(report(stats), /success=0 error=0 pending=0 unknown\/cancelled=1/);
  stats.permitted({ ...call, toolCallId: 'next' }, main);
  stats.result({ ...result, toolCallId: 'next' }, main);
  const russian = stats.lines((_, ru) => ru).join('\n');
  assert.match(russian, /расширение: одобрено=1 отказов=0/);
  assert.match(russian, /успех=1 ошибок=0 ожидается=0 неизвестно\/отменено=1/);
});

test('duplicate, reused and missing identities cannot manufacture a successful result', () => {
  const stats = new Outcomes();
  for (let i = 0; i < 3; i++) stats.permitted(call, main);
  stats.result(result, main);
  stats.permitted({ ...call, toolCallId: '' }, main);
  stats.result({ ...result, toolCallId: '' }, main);
  assert.match(report(stats), /success=0 error=0 pending=0 unknown\/cancelled=4/);
  const other = { ...result, toolCallId: 'other' };
  stats.permitted(other, main);
  stats.result({ ...other, isError: true }, main);
  stats.permitted(other, main);
  stats.result(other, main);
  assert.match(report(stats), /success=0 error=1 pending=0 unknown\/cancelled=5/);
});

test('foreign sessions and agents cannot consume or create permits, or contribute answers', () => {
  const stats = new Outcomes();
  const sub = context('session', 'Main', 'sub');
  const foreign = context('foreign');
  stats.resolved({ ...answer, sessionId: 'foreign' }, main);
  stats.permitted(call, sub);
  stats.permitted(call, main);
  for (const ctx of [sub, foreign, context('session', 'other')]) {
    stats.resolved({ ...answer, sessionId: ctx.sessionManager.getSessionId() }, ctx);
    stats.permitted(call, ctx);
    stats.result(result, ctx);
  }
  assert.match(report(stats), /local: approved=0 denied=0/);
  assert.match(report(stats), /success=0 error=0 pending=1 unknown\/cancelled=0/);
  stats.result({ ...result, isError: true }, main);
  assert.match(report(stats), /success=0 error=1/);
});

test('reset forgets answers, matching history and pending calls; a late result cannot bind the new session', () => {
  const stats = new Outcomes();
  stats.resolved(answer, main);
  stats.permitted(call, main);
  stats.permitted({ ...call, toolCallId: 'done' }, main);
  stats.result({ ...result, toolCallId: 'done', isError: true }, main);
  stats.reset();
  stats.result(result, main);
  const next = context('next', 'new-main');
  stats.resolved({ ...answer, sessionId: 'next', by: 'extension' }, next);
  stats.permitted(call, next);
  stats.result(result, next);
  assert.match(report(stats), /local: approved=0 denied=0/);
  assert.match(report(stats), /extension: approved=1 denied=0/);
  assert.match(report(stats), /success=1 error=0 pending=0 unknown\/cancelled=0/);
});

test('overflow is visible and does not evict an earlier permit or count a later unmatched result', () => {
  const stats = new Outcomes();
  for (let i = 0; i < 2048; i++) stats.permitted({ ...call, toolCallId: String(i) }, main);
  stats.result({ ...result, toolCallId: '0', isError: true }, main);
  stats.result({ ...result, toolCallId: '2047' }, main);
  stats.end();
  assert.match(report(stats), /success=0 error=1 pending=0 unknown\/cancelled=2047/);
  assert.match(report(stats), /incomplete/i);
});
