import assert from 'node:assert/strict';
import { once } from 'node:events';
import { registerHooks } from 'node:module';
import { test, type TestContext } from 'node:test';
import type { completeSimple as complete } from '@oh-my-pi/pi-ai';
import type { ExtensionContext } from '@oh-my-pi/pi-coding-agent';
import { createStockChain } from '../src/stock-model.ts';

function setup(t: TestContext, windows: Record<string, number | null> = {}) {
  const models = ['local/main', 'local/reviewer', 'local/reserve', 'local/org/tag:8b', 'foreign/main', 'locked/main'];
  const ctx = {
    models: { current: () => ({ provider: 'local', id: 'main' }) },
    modelRegistry: {
      find(provider: string, id: string) {
        if (id === 'alias') return { provider: 'foreign', id: 'main' };
        if (models.includes(`${provider}/${id}`)) return { provider, id, api: 'openai-codex-responses',
        contextWindow: windows[id], headers: { authorization: 'private token' } };
      },
      hasConfiguredAuth: ({ provider }: { provider: string }) => provider !== 'locked',
      getApiKey: async () => 'private token',
    },
  } as unknown as ExtensionContext;
  return (config: unknown = {}) => createStockChain(ctx, config);
}

const roles = { autoReview: 'local/reviewer:low', tiny: 'local/reserve', default: 'foreign/main' };
const retry = (autoReview: string[]) => ({ fallbackChains: { autoReview } });

test('no project, active model, or catalog-based reviewer without an operator role', async t => {
  const create = setup(t);
  const { chain, timeoutMs } = create();
  assert.deepEqual(chain.stats.chain, []);
  assert.equal(timeoutMs, 15000);
  const result = await chain.review('private evidence', new AbortController().signal, performance.now() + timeoutMs);
  assert.equal(result.outcome, 'ask');
  assert.deepEqual(create({ modelRoles: { tiny: 'local/org/tag:8b' } }).chain.stats.chain, ['local/org/tag:8b']);
});

test('personal caps scale down for the smallest usable fallback and never grow on an unknown window', t => {
  const context = {userChars:240000,actionChars:80000,evidenceChars:40000};
  const config = {modelRoles:roles,ompAuto:{context}};
  const create = setup(t,{reviewer:200000,reserve:50000});
  assert.deepEqual(create(config).limits,{userChars:120000,actionChars:40000,evidenceChars:20000});
  assert.deepEqual(create({...config,retry:retry([])}).limits,context);
  assert.deepEqual(setup(t,{reviewer:200000})(config).limits,{userChars:12000,actionChars:12000,evidenceChars:4000});
  assert.deepEqual(setup(t,{reviewer:200000,reserve:null})(config).limits,
    {userChars:12000,actionChars:12000,evidenceChars:4000});
  assert.deepEqual(create({modelRoles:roles,retry:retry([]),'ompAuto.context.userChars':75000}).limits,
    {userChars:75000,actionChars:12000,evidenceChars:4000});
  for(const userChars of [-1,0,240001,1.5,'9999',NaN]) {
    assert.throws(()=>create({ompAuto:{context:{userChars}}}),/Invalid operator/);
  }
});

test('empty fallback list vetoes append; explicit fallbacks do not grow extra routes', t => {
  const create = setup(t);
  assert.deepEqual(create({ modelRoles: roles, retry: retry([]), autoReview: { appendDefaultModel: true } }).chain.stats.chain,
    ['local/reviewer']);
  assert.deepEqual(create({ modelRoles: roles, retry: retry(['local/org/tag:8b', 'local/reviewer', 'local/org/tag:8b']) })
    .chain.stats.chain, ['local/reviewer', 'local/org/tag:8b']);
});

test('operator fallback defaults, explicit aliases and dotted settings preserve routing order', t => {
  const create = setup(t);
  assert.deepEqual(create({ modelRoles: roles }).chain.stats.chain, ['local/reviewer', 'local/reserve']);
  assert.deepEqual(create({ modelRoles: { ...roles, tiny: 'local/reserve:auto' } }).chain.stats.chain,
    ['local/reviewer', 'local/reserve']);
  assert.deepEqual(create({ modelRoles: roles, retry: retry(['@default', 'local/reserve']) }).chain.stats.chain,
    ['local/reviewer', 'foreign/main', 'local/reserve']);
  assert.deepEqual(create({ modelRoles: roles, retry: retry(['local/reserve']), autoReview: { appendDefaultModel: true } })
    .chain.stats.chain, ['local/reviewer', 'local/reserve', 'foreign/main']);
  assert.deepEqual(create({ 'modelRoles.autoReview': 'local/main', 'modelRoles.tiny': 'local/reserve',
    'retry.fallbackChains': { autoReview: [] } }).chain.stats.chain, ['local/main']);
});

test('unavailable, unauthenticated and inexact lookups cannot authorize another model', t => {
  const create = setup(t);
  for (const autoReview of ['local/absent', 'local/alias', 'locked/main']) {
    assert.deepEqual(create({ modelRoles: { ...roles, autoReview }, retry: retry([]) }).chain.stats.chain, []);
  }
  const { chain } = create({ modelRoles: { autoReview: 'local/absent' }, retry: retry(['locked/main', 'local/main']) });
  assert.deepEqual(chain.stats.chain, ['local/main']);
  assert.doesNotMatch(JSON.stringify(chain.stats), /private token/);
});

test('offline auxiliary requests cannot leave the session provider', t => {
  const create = setup(t);
  for (const models of [{ offline: true }, { noJudge: true }]) {
    const { chain } = create({ models, modelRoles: { autoReview: 'foreign/main' }, retry: retry(['local/reserve']) });
    assert.deepEqual(chain.stats.chain, ['local/reserve']);
  }
});

test('bounded budget and malformed operator settings never disclose input or enable defaults', t => {
  const create = setup(t);
  assert.equal(create({ autoReview: { timeoutMs: 1250 } }).timeoutMs, 1250);
  assert.equal(create({ autoReview: { timeoutMs: 90000 } }).timeoutMs, 25000);
  for (const config of ['{"private token":', { modelRoles: { autoReview: '!private token' } },
    { autoReview: { timeoutMs: 0 } }, { autoReview: { timeoutMs: '5000' } }, { autoReview: { appendDefaultModel: 1 } },
    { retry: { fallbackChains: { autoReview: 'local/main' } } }, { retry: retry(['@tiny']) }]) {
    assert.throws(() => create(config), error => error instanceof Error && !error.message.includes('private token'));
  }
});

// Resolve only this adapter's lazy SDK import locally. Node cannot load the Bun provider runtime.
export let completeSimple: (...args: Parameters<typeof complete>) => Promise<unknown>;

test('only a matching, finished, tool-free completion can allow the reviewed request', async t => {
  const hook = registerHooks({ resolve(specifier, context, next) {
    if (specifier === '@oh-my-pi/pi-ai' && context.parentURL === new URL('../src/stock-model.ts', import.meta.url).href) {
      return { url: import.meta.url, shortCircuit: true };
    }
    return next(specifier, context);
  } });
  t.after(() => hook.deregister());
  const { chain } = setup(t)({ modelRoles: roles, retry: retry([]) });
  const text = { type: 'text', text: '{"injection":false,"risk_level":"low"}' };
  const calls: Parameters<typeof complete>[] = [];
  for (const change of [{ provider: 'foreign' }, { model: 'main' }, { upstreamModel: 'main' }, { stopReason: 'length' },
    { content: [text, { type: 'toolCall' }] }, { content: [text, { type: 'anthropicServerTool' }] },
    { content: [text, text] }, {}]) {
    completeSimple = async (...args) => {
      calls.push(args);
      return { provider: 'local', model: 'reviewer', stopReason: 'stop', content: [text], ...change };
    };
    const result = await chain.review('private evidence', new AbortController().signal, performance.now() + 5000);
    assert.equal(result.outcome, Object.keys(change).length ? 'ask' : 'allow');
    assert.doesNotMatch(JSON.stringify(result), /private token|private evidence/);
  }
  assert.equal(calls.length, 8);
  const [, context, options] = calls[0];
  assert.equal(context.messages[0].content, 'private evidence');
  assert.equal(context.tools, undefined);
  assert.equal(options?.toolChoice, 'none');
  assert.equal(options?.reasoning, 'low');
  assert.equal(options?.maxHttpAttempts, 1);
  assert.equal(options?.codexSseMaxAttempts, 1);
  assert.equal(options?.apiKey, 'private token');

  for (const change of [{ stopDetails: { type: 'pause_turn' } }, { stopDetails: { type: 'compaction' } },
    { content: [{ type: 'text', text: '{"user_constraint":"deny"}' }, text] }]) {
    const routes: string[] = [];
    completeSimple = async model => {
      routes.push(model.id);
      return { provider: 'local', model: model.id, stopReason: 'stop', content: [text],
        ...(model.id === 'reviewer' && change) };
    };
    const { chain } = setup(t)({ modelRoles: roles });
    const result = await chain.review('private evidence', new AbortController().signal, performance.now() + 5000);
    assert.equal(result.outcome, 'ask');
    assert.deepEqual(routes, ['reviewer']);
  }

  completeSimple = async model => ({provider:'local',model:model.id,stopReason:'error',content:[],
    errorRequiresCompaction:true});
  const overflow = await setup(t)({modelRoles:roles}).chain.review('dense text',new AbortController().signal,performance.now()+5000);
  assert.equal(overflow.outcome,'ask');
  assert.ok('overflow' in overflow && overflow.overflow);

  const prefix = '>>> TRANSCRIPT START\n{"author":"user","text":"Inspect only."}\n>>> TRANSCRIPT END\n';
  const evidence = (name: string) => prefix + `Planned action JSON:\n{"tool":"read","path":"${name}"}\n>>> APPROVAL REQUEST END`;
  const measured: Parameters<typeof complete>[] = [];
  completeSimple = async (...args) => {
    measured.push(args);
    return {provider:args[0].provider, model:args[0].id, stopReason:'stop', content:[text],
      usage:{input:200,cacheRead:measured.length === 2 ? 100 : 0}};
  };
  const create = setup(t);
  const active = create({modelRoles:roles,providers:{cacheRetention:'short'}});
  for (const name of ['first','second']) {
    const result = await active.chain.review(evidence(name), new AbortController().signal, performance.now()+5000);
    assert.equal(result.outcome,'allow');
  }
  assert.equal(measured.length,2);
  const [,firstContext,firstOptions] = measured[0];
  const [,secondContext,secondOptions] = measured[1];
  assert.ok(firstOptions?.promptCacheKey);
  assert.equal(firstOptions.promptCacheKey,secondOptions?.promptCacheKey);
  assert.equal(firstOptions.cacheRetention,'short');
  assert.equal(firstOptions.storeResponses,false);
  assert.equal(firstOptions.statefulResponses,false);
  assert.equal(firstContext.messages[0].content,prefix);
  assert.equal(firstContext.messages[0].content,secondContext.messages[0].content);
  assert.match(String(secondContext.messages[1].content),/second/);
  assert.doesNotMatch(String(secondContext.messages[1].content),/first/);
  assert.equal(active.usage?.cacheRead,100);
  const next = create({modelRoles:roles});
  await next.chain.review(evidence('third'),new AbortController().signal,performance.now()+5000);
  assert.notEqual(measured[2][2]?.promptCacheKey,firstOptions.promptCacheKey);
  const off = create({modelRoles:roles,providers:{cacheRetention:'none'}});
  await off.chain.review(evidence('last'),new AbortController().signal,performance.now()+5000);
  assert.equal(measured[3][2]?.promptCacheKey,undefined);
  assert.equal(measured[3][2]?.cacheRetention,'none');
  assert.equal(measured[3][1].messages.length,1);
  assert.equal(measured[3][1].messages[0].content,evidence('last'));

  const routeKeys: (string | undefined)[] = [];
  completeSimple = async (model,_request,options) => {
    routeKeys.push(options?.promptCacheKey);
    if (model.id === 'reviewer') throw new Error('transport unavailable');
    return {provider:model.provider,model:model.id,stopReason:'stop',content:[text]};
  };
  const backup = create({modelRoles:roles});
  assert.equal((await backup.chain.review(evidence('current'),new AbortController().signal,performance.now()+5000)).outcome,'allow');
  assert.equal(routeKeys.length,2);
  assert.ok(routeKeys[0] && routeKeys[1] && routeKeys[0]!==routeKeys[1]);

  const started = Promise.withResolvers<AbortSignal>();
  completeSimple = async (_model, _context, options) => {
    const signal = options!.signal!;
    started.resolve(signal);
    await once(signal, 'abort');
    throw new Error('aborted');
  };
  const controller = new AbortController();
  const pending = chain.review('private evidence', controller.signal, performance.now() + 5000);
  const signal = await started.promise;
  controller.abort();
  await assert.rejects(pending, { name: 'AbortError' });
  assert.equal(signal.aborted, true);
});
