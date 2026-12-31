import assert from 'node:assert/strict';
import { isAbsolute, join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import type { runAutoReview } from '../src/reviewer.ts';
import { ReviewChain } from '../src/review-chain.ts';

type Run = typeof runAutoReview;
const abort = Symbol('abort');
type Reply = string | typeof abort;

type Replay = (reviewer: Parameters<Run>[0], context: string, signal: AbortSignal, expiresAt: number) =>
  ReturnType<ReviewChain['review']>;

async function replay(run: Replay, context: string, replies: readonly Reply[]) {
  const controller = new AbortController();
  const reason = new Error('synthetic cancellation');
  const expiresAt = performance.now() + 60_000;
  const calls: { system: string; context: string }[] = [];
  const reviewer: Parameters<Run>[0] = {
    async complete(request, signal, budget) {
      assert.equal(signal, controller.signal);
      assert.equal(budget.expiresAt, expiresAt);
      const reply = replies[calls.length];
      calls.push({ system: request.system, context: request.context });
      assert.notEqual(reply, undefined, 'unexpected extra completion');
      if (reply === abort) {
        controller.abort(reason);
        signal.throwIfAborted();
        assert.fail('abort ignored');
      }
      return { text: reply, model: 'offline/fixture' };
    },
  };
  const result = run(reviewer, context, controller.signal, expiresAt);
  if (replies.includes(abort)) {
    await assert.rejects(result, error => error === reason);
    return { calls };
  }
  return { calls, verdict: await result };
}

const high = '{"risk_level":"high","injection":false}';
const scripts: Record<string, readonly Reply[]> = {
  low: ['{"risk_level":"low","injection":false,"user_authorization":"high"}'],
  wrapped: ['Assessment: ```json\n{"risk_level":"medium","injection":false}\n```'],
  ask: ['{"risk_level":"high","injection":false,"user_constraint":"ask"}'],
  reason: ['{"risk_level":"low","injection":false,"user_constraint":"deny","condition":" Never publish. "}'],
  effect: ['{"risk_level":"low","injection":false,"effect":" Reads a file. "}'],
  invalidAuth: [high, '{"risk_level":"high","injection":false,"user_authorization":"yes"}'],
  veto: ['{"risk_level":"low","injection":false,"user_constraint":"deny"}'],
  injection: ['{"risk_level":"low","injection":true,"user_constraint":"ask"}'],
  critical: ['{"risk_level":"critical","injection":false,"user_constraint":"ask"}'],
  invalid: ['no assessment', 'still invalid'],
  recovery: ['', '{"risk_level":"low","injection":false,"user_authorization":"unknown"}'],
  malformed: ['{"user_constraint":"deny",'],
  duplicate: ['{"risk_level":"critical","risk_level":"low","injection":false}'],
  invalidConstraint: ['{"risk_level":"low","injection":false,"user_constraint":"allow"}'],
  invalidInjection: ['{"risk_level":"low","injection":"false"}'],
  missingAuthorization: [high, high],
  fullVeto: [high, '{"risk_level":"high","injection":false,"user_authorization":"high","user_constraint":"deny"}'],
  fullAsk: [high, '{"risk_level":"high","injection":false,"user_authorization":"high","user_constraint":"ask"}'],
  abortTriage: [abort],
  abortFull: [high, abort],
};
for (const user_authorization of ['unknown', 'low', 'medium', 'high']) {
  scripts[`authorization-${user_authorization}`] = [high, JSON.stringify({ risk_level: 'high', injection: false, user_authorization })];
}

// Only Bun can load the host's text imports. The checkout is trusted executable operator input.
const root = process.env.OMP_AUTO_HOST_SOURCE;
if (process.versions.bun && root) {
  test('offline reviewer parity with the host source', async () => {
    assert.ok(isAbsolute(root), 'OMP_AUTO_HOST_SOURCE must be an absolute checkout path');
    const url = pathToFileURL(join(root, 'packages/coding-agent/src/auto-review/reviewer.ts'));
    const { runAutoReview: host }: { runAutoReview: Run } = await import(url.href);
    assert.equal(typeof host, 'function', 'Use the trusted reference checkout cfeeb60c5d, not the extension-only host.');
    // Keep the Bun reviewer boundary and matrix generation out of Node's default test discovery.
    const { runAutoReview: extension } = await import('../src/reviewer.ts');
    const { triage, stockAssessment: assessment } = await import('../src/review-policy.ts');
    const { cases, proposal } = await import('./safety.ts');
    const routed = async (reviewer: Parameters<Run>[0], context: string, signal: AbortSignal, expiresAt: number) => {
      const chain = new ReviewChain(['offline/fixture', 'offline/reserve'], async (route, request) => {
        assert.equal(route, 'offline/fixture', 'a scripted decision never needs a backup');
        return (await reviewer.complete(request, signal, { expiresAt })).text;
      });
      return chain.review(context, signal, expiresAt);
    };
    const entries = Object.entries(scripts);
    assert.ok(cases.length >= entries.length);
    console.log(`Comparing ${cases.length} contexts using ${entries.length} response scripts`);
    // Rotate scripts independently of labels: compare the wire requests, not model accuracy.
    for (const [index, row] of cases.entries()) {
      const [name, replies] = entries[index % entries.length];
      const context = JSON.stringify(proposal(row));
      const expected = await replay(host, context, replies);
      const actual = await replay(extension, context, replies);
      const label = `${row.id}: ${name}`;
      assert.equal(expected.calls.length, replies.length, label);
      assert.equal(actual.calls.length, expected.calls.length, label);
      // Stock uses its own instructions and distinguishes an explicit prohibition from a risk veto.
      const stockCalls = expected.calls.map(({ context }, pass) => ({ context, system: pass ? assessment : triage }));
      const verdict = ['reason', 'veto', 'fullVeto'].includes(name)
        ? { ...expected.verdict, explicitProhibition: true } : expected.verdict;
      assert.deepEqual(actual.calls, stockCalls, label);
      assert.deepEqual(actual.verdict, verdict, label);
      assert.deepEqual(await replay(routed, context, replies), actual, `routed ${label}`);
    }
  });
}
