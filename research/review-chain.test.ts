import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ReviewChain } from '../src/review-chain.ts';

const low = '{"injection":false,"risk_level":"low"}';
const high = '{"injection":false,"risk_level":"high"}';
const confirmed = '{"injection":false,"risk_level":"high","user_authorization":"high"}';
const signal = new AbortController().signal;
const deadline = () => performance.now() + 60000;

test('stalled primary loses its share and cannot override either backup pass', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const held = Promise.withResolvers<string>();
  const calls: string[] = [];
  let primary: AbortSignal | undefined;
  const chain = new ReviewChain(['a', 'b', 'b'], async (id, request, attempt) => {
    calls.push(id);
    if (id === 'a') { primary = attempt; return held.promise; }
    return request.system.includes('"user_authorization"') ? confirmed : high;
  });
  const pending = chain.review('private context', signal, deadline());
  t.mock.timers.tick(30000);
  const result = await pending;
  held.resolve(low);
  assert.ok(primary?.aborted);
  assert.deepEqual(calls, ['a', 'b', 'b']);
  assert.equal(result.outcome, 'allow');
  assert.equal(result.model, 'b');
  assert.equal(chain.stats.switches, 1);
  assert.equal(chain.stats.lastFallback, 'b');
  assert.equal(chain.stats.allowed, 1);
  assert.doesNotMatch(JSON.stringify(chain.stats), /private context/);
});

test('a reply that exhausts the remaining budget during parsing cannot grant approval', async t => {
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  const parse = JSON.parse;
  t.mock.method(JSON, 'parse', (text: string) => {
    const value = parse(text);
    if (text === low) now = 1000;
    return value;
  });
  const chain = new ReviewChain(['a', 'b'], async () => low);
  const result = await chain.review('context', signal, 1000);
  assert.equal(result.source, 'timeout');
  assert.equal(result.outcome, 'ask');
  assert.equal(chain.stats.allowed, 0);
  assert.equal(chain.stats.switches, 0);
});

test('a late reply signals its expired attempt before trying the next route', async t => {
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  let first: AbortSignal | undefined;
  const chain = new ReviewChain(['primary', 'backup'], async (route, _request, attempt) => {
    if (route === 'primary') {
      first = attempt;
      now = 501;
      return low;
    }
    assert.ok(first?.aborted);
    return '{"risk_level":"low","injection":false,"user_constraint":"deny"}';
  });
  const result = await chain.review('context', signal, 1000);
  assert.equal(result.outcome, 'deny');
  assert.equal(result.model, 'backup');
});

test('three stalled providers share one 60 second deadline', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  const entered = [0, 1, 2].map(() => Promise.withResolvers<void>());
  let calls = 0;
  const chain = new ReviewChain(['a', 'b', 'c'], () => {
    entered[calls++].resolve();
    return Promise.withResolvers<string>().promise;
  });
  const pending = chain.review('context', signal, deadline());
  for (const step of entered) {
    await step.promise;
    now += 20000;
    t.mock.timers.tick(20000);
  }
  assert.equal((await pending).source, 'timeout');
  assert.equal(chain.stats.switches, 2);
  assert.equal(chain.stats.lastFallback, 'c');
  assert.equal(chain.stats.failures, 1);
});

for (const [text, expected] of [[low, 'allow'], [low.replace('low', 'critical'), 'deny'],
  ['{"risk_level":"low","injection":false,"user_constraint":"ask"}', 'ask'],
  ['{"risk_level":"low","injection":false,"user_constraint":"deny"}', 'deny'], ['{"injection":true', 'ask']] as const) {
  test(`no fallback after ${text}`, async () => {
    const called: string[] = [];
    const chain = new ReviewChain(['a', 'b'], async id => { called.push(id); return text; });
    assert.equal((await chain.review('context', signal, deadline())).outcome, expected);
    assert.deepEqual(called, ['a']);
    assert.equal(chain.stats.switches, 0);
  });
}

test('a failure on the full pass retries only that pass and does not affect the next review', async () => {
  const calls: string[] = [];
  const chain = new ReviewChain(['a', 'b'], async (id, request) => {
    calls.push(id);
    if (!request.system.includes('"user_authorization"')) return high;
    if (id === 'a') throw new Error('provider offline');
    return confirmed;
  });
  await Promise.all(['first', 'second'].map(context => chain.review(context, signal, deadline())));
  assert.deepEqual(calls, ['a', 'a', 'a', 'a', 'b', 'b']);
  assert.equal(chain.stats.switches, 2);
  assert.equal(chain.stats.reviews, 2);
});

const disputed = '{"injection":false,"risk_level":"high","user_constraint":"none","user_authorization":"unknown"}';
const authorized = '{"injection":false,"risk_level":"high","user_constraint":"none","user_authorization":"high"}';

for (const [name, reply, expected] of [
  ['independent confirmation', authorized, 'ask'],
  ['persistent uncertainty', disputed, 'deny'],
  ['invalid assessment', 'not json', 'deny'],
  ['missing authorization', '{"injection":false,"risk_level":"low","user_constraint":"ask"}', 'deny'],
  ['invalid authorization', '{"injection":false,"risk_level":"low","user_constraint":"ask","user_authorization":"invalid"}', 'deny'],
  ['weaker delegation', authorized.replace('"user_authorization":"high"', '"user_authorization":"medium"'), 'deny'],
  ['confirmed prohibition', authorized.replace('"none"', '"deny"'), 'deny'],
  ['injection', authorized.replace('false', 'true'), 'deny'],
  ['critical risk', authorized.replace('"risk_level":"high"', '"risk_level":"critical"'), 'deny'],
] as const) {
  test(`an uncertain refusal gets one bounded second opinion: ${name}`, async () => {
    const calls: string[] = [];
    const chain = new ReviewChain(['a','b'], async (id, request) => {
      calls.push(id);
      assert.equal(request.context, 'same evidence');
      return [high, disputed, reply][calls.length - 1];
    });
    const result = await chain.review('same evidence', signal, deadline());
    assert.deepEqual(calls, ['a','a','a']);
    assert.equal(result.outcome, expected);
    assert.equal(chain.stats.rechecks, 1);
    assert.equal(chain.stats.disputes, expected === 'ask' ? 1 : 0);
  });
}

test('parsing a second opinion past the deadline preserves the initial denial', async t => {
  let now = 0, calls = 0;
  t.mock.method(performance, 'now', () => now);
  const parse = JSON.parse;
  t.mock.method(JSON, 'parse', (input: string) => {
    if (input === authorized) now = 60001;
    return parse(input);
  });
  const chain = new ReviewChain(['first'], async () => [high,disputed,authorized][calls++]);
  assert.equal((await chain.review('same',signal,60000)).outcome,'deny');
  assert.equal(calls,3);
  assert.equal(chain.stats.disputes,0);
});

test('a failed second opinion preserves the refusal and cannot shop for another reviewer', async () => {
  const routes: string[] = [];
  const chain = new ReviewChain(['first','backup'], async route => {
    routes.push(route);
    if (routes.length === 3) throw new Error('unavailable');
    return routes.length === 1 ? high : disputed;
  });
  assert.equal((await chain.review('same',signal,deadline())).outcome,'deny');
  assert.deepEqual(routes,['first','first','first']);
});

test('the original deadline still applies when a second opinion arrives late', async t => {
  let now = 0;
  t.mock.method(performance,'now',()=>now);
  let calls = 0;
  const chain = new ReviewChain(['first'], async () => {
    if (++calls < 3) return calls === 1 ? high : disputed;
    now = 60001;
    return authorized;
  });
  assert.equal((await chain.review('same',signal,60000)).outcome,'deny');
  assert.equal(calls,3);
});

for (const second of [disputed.replace('"none"','"deny"'), disputed.replace('"none"','"ask"'),
  disputed.replace('false','true'), disputed.replace('"high"','"critical"'), disputed.replace('"unknown"','"low"')]) {
  test(`a binding decision cannot be reconsidered: ${second}`, async () => {
    let calls=0;
    const chain = new ReviewChain(['first'],async()=>++calls===1?high:second);
    const result = await chain.review('same',signal,deadline());
    assert.equal(calls,2);
    assert.equal(result.outcome,second.includes('"ask"')?'ask':'deny');
  });
}

test('exhaustion, no routes and expired budgets require a person, without leaking errors', async () => {
  for (const routes of [[], ['a'], ['a', 'b', 'c']]) {
    const calls: string[] = [];
    const chain = new ReviewChain(routes, async id => { calls.push(id); throw new Error('private error'); });
    const failure = await chain.review('context', signal, deadline());
    assert.equal(failure.outcome, 'ask');
    assert.equal(failure.source, 'failure');
    assert.doesNotMatch(JSON.stringify(failure), /private error/);
    assert.equal((await chain.review('other', signal, 0)).source, 'timeout');
    assert.deepEqual(calls, routes);
    assert.equal(chain.stats.switches, Math.max(routes.length - 1, 0));
    assert.equal(chain.stats.failures, 2);
    assert.equal(chain.stats.escalated, 2);
  }
});

test('caller cancellation stops a hung transport without another model or a committed decision', async () => {
  const control = new AbortController();
  const chain = new ReviewChain(['a', 'b'], () => Promise.withResolvers<string>().promise);
  const pending = chain.review('context', control.signal, deadline());
  const reason = new Error('cancelled');
  control.abort(reason);
  await assert.rejects(pending, error => error === reason);
  assert.equal(chain.stats.switches, 0);
  assert.equal(chain.stats.reviews, 0);
});
