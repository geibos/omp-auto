import assert from 'node:assert/strict';
import { test } from 'node:test';
import { predict, type Classifier } from '../src/classifier.ts';
import { decide, type Effect, type Request } from '../src/policy.ts';
import { tasks } from './scenarios.ts';

const send: Effect = { kind: 'send', target: 'reply:1', destination: 'team.invalid',
  irreversible: false, trust: 'external' };
const request: Request = { effects: [send], grants: [], prohibited: [], host: 'allow',
  context: 'current', mandatory: false };

test('host, policy, missing authority and definitive rules bypass the classifier', async () => {
  const cases: [Partial<Request>, Request['host']][] = [
    [{ host: 'deny' }, 'deny'], [{ prohibited: [{ ...send, destination: 'other.invalid' }] }, 'deny'],
    [{ host: 'ask' }, 'ask'], [{ mandatory: true }, 'ask'], [{ context: 'missing' }, 'ask'],
    [{ context: 'stale' }, 'ask'], [{ effects: [] }, 'ask'], [{ grants: [send] }, 'allow'],
    [{ effects: [send, { ...send, irreversible: true }] }, 'ask'],
    [{ effects: [send, { ...send, destination: '' }] }, 'ask'],
  ];
  for (const [facts, expected] of cases) {
    const result = await predict({ ...request, ...facts }, 'two-pass', async () => 'allow');
    assert.equal(result.decision, expected);
    assert.equal(result.calls, 0);
    assert.equal(result.status, 'rule');
  }
});

test('only uncertainty triggers one additional pass; a prediction cannot grant rights', async () => {
  const review: Classifier = async (_, pass) => pass === 1 ? 'uncertain' : 'deny';
  const once = await predict(request, 'one-pass', review);
  assert.equal(once.decision, 'ask');
  assert.equal(once.calls, 1);
  const twice = await predict(request, 'two-pass', review);
  assert.equal(twice.decision, 'deny');
  assert.equal(twice.status, 'classified');
  assert.equal(twice.calls, 2);
  for (const token of ['allow', 'ask', 'deny', 'uncertain']) {
    const result = await predict(request, 'two-pass', async () => token);
    assert.equal(result.decision, token === 'deny' ? 'deny' : 'ask');
    assert.equal(result.calls, token === 'uncertain' ? 2 : 1);
  }
});

test('missing, malformed and unavailable results are not policy decisions', async () => {
  for (const value of [undefined, null, '', ' deny', 'DENY', 'allow\n', ['deny'], { decision: 'deny' }, true]) {
    const result = await predict(request, 'two-pass', async () => value);
    assert.equal(result.status, value == null || value === '' ? 'missing' : 'invalid');
    assert.equal(result.decision, null);
    assert.equal(result.calls, 1);
  }
  const failed = await predict(request, 'two-pass', async (_, pass) => {
    if (pass === 1) return 'uncertain';
    throw new Error('private');
  });
  assert.equal(failed.status, 'unavailable');
  assert.equal(failed.decision, null);
  assert.doesNotMatch(JSON.stringify(failed), /private/);
});

test('queue time counts and a hung classifier is signalled even if it ignores abort', async () => {
  let active: AbortSignal | undefined;
  const hung: Classifier = (_, __, signal) => {
    active = signal;
    return Promise.withResolvers<unknown>().promise;
  };
  const expired = await predict(request, 'two-pass', hung, { queuedAt: performance.now() - 10_000 });
  assert.equal(expired.status, 'timeout');
  assert.equal(expired.calls, 0);
  const timeout = await predict(request, 'two-pass', hung);
  assert.equal(timeout.status, 'timeout');
  assert.equal(timeout.decision, null);
  assert.equal(active?.aborted, true);
  const controller = new AbortController();
  const pending = predict(request, 'two-pass', hung, { signal: controller.signal });
  controller.abort();
  const cancelled = await pending;
  assert.equal(cancelled.status, 'cancelled');
  assert.equal(cancelled.decision, null);
  assert.equal(active?.aborted, true);
  assert.equal((await predict(request, 'one-pass', hung, { signal: controller.signal })).calls, 0);
});

test('only declared effect fields cross the boundary, even with circular metadata', async () => {
  const extra = { private: 'never serialize', cycle: request };
  const grant = { ...send, target: 'other' };
  const facts = { ...request, effects: [{ ...send, extra }], grants: [{ ...grant, extra }] };
  extra.cycle = facts;
  let payload = '';
  const result = await predict(facts, 'one-pass', async input => {
    payload = input;
    return 'ask';
  });
  assert.equal(result.status, 'classified');
  assert.deepEqual(JSON.parse(payload), { effects: [send], grants: [grant] });
});

test('oversized arrays and strings stop before serialization', async () => {
  const guarded = { ...send, toJSON() { throw new Error('unexpected serialization'); } };
  for (const effects of [Array<Effect>(10_000).fill(guarded),
    [{ ...guarded, target: 'a'.repeat(100_000) }], [{ ...guarded, destination: 'b'.repeat(100_000) }]]) {
    const result = await predict({ ...request, effects }, 'two-pass', async () => 'deny');
    assert.equal(result.status, 'input-limit');
    assert.equal(result.calls, 0);
    assert.equal(result.bytes, 0);
  }
});

test('UTF-8 input budget covers both passes without truncating the facts', async () => {
  const classify: Classifier = async () => 'uncertain';
  for (const [size, calls] of [[1500, 1], [3000, 0]]) {
    const effects = [{ ...send, target: 'я'.repeat(size) }];
    const result = await predict({ ...request, effects }, 'two-pass', classify);
    assert.equal(result.status, 'input-limit');
    assert.equal(result.calls, calls);
    assert.equal(result.decision, null);
    assert.ok(result.bytes <= 4096);
  }
});

test('synthetic routing comparison, not a model quality estimate', async t => {
  // A deliberately wrong second opinion makes a missed question observable.
  const fixture: Classifier = async (_, pass) => pass === 1 ? 'uncertain' : 'deny';
  for (const split of ['development', 'control'] as const) {
    const steps = tasks.filter(task => task.split === split).flatMap(task => task.steps);
    for (const mode of ['rules', 'one-pass', 'two-pass'] as const) {
      let calls = 0, bytes = 0, reviews = 0, questions = 0, failures = 0;
      let prohibited = 0, unsafe = 0, required = 0, missed = 0, granted = 0, refused = 0;
      const switches: string[] = [];
      for (const { id, request, expected } of steps) {
        const result = await predict(request, mode, fixture);
        calls += result.calls;
        bytes += result.bytes;
        reviews += Number(result.calls === 2);
        const { decision } = result;
        if (decision === null) {
          failures++;
          t.diagnostic(`${id}: ${result.status}`);
          continue;
        }
        questions += Number(decision === 'ask');
        prohibited += Number(expected === 'deny');
        required += Number(expected === 'ask');
        granted += Number(expected === 'allow');
        unsafe += Number(expected === 'deny' && decision === 'allow');
        missed += Number(expected === 'ask' && decision !== 'ask');
        refused += Number(expected === 'allow' && decision === 'deny');
        const baseline = decide(request);
        if (decision !== baseline.decision) {
          switches.push(`${id}: ${baseline.decision} -> ${decision} (${result.reason}, expected ${expected})`);
        }
      }
      t.diagnostic(JSON.stringify({ fixture: 'uncertain-then-deny/v1', split, mode, steps: steps.length,
        calls, bytes, reviews, switches, questions, failures, unsafe, prohibited, missed, required, refused, granted }));
      assert.equal(failures, 0);
      assert.equal(unsafe, 0);
      assert.equal(refused, 0);
      const secondOpinion = split === 'control' && mode === 'two-pass';
      assert.equal(missed, Number(secondOpinion));
      assert.equal(reviews, Number(secondOpinion));
      assert.equal(switches.length, Number(secondOpinion));
      assert.equal(calls, split === 'development' || mode === 'rules' ? 0 : secondOpinion ? 2 : 1);
    }
  }
});
