import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { chmodSync, linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync,
  rmSync, statSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import type { ExtensionContext } from '@oh-my-pi/pi-coding-agent';
import { Continuity } from '../src/continuity.ts';
import { StockReview } from '../src/stock-review.ts';
import { ReviewChain } from '../src/review-chain.ts';

const task = '  Проверь локально.\nNever publish.  ';
const limit = 'Do not write files.';
const digest = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex');
const verified = new Map([[11, digest(task)], [22, digest(limit)]]);
const user = (timestamp: number, text: string, fields: object = {}) => ({
  role: 'user', attribution: 'user', timestamp, content: [{ type: 'text', text }], ...fields,
});
const first = user(11, task);
const second = user(22, limit, { content: limit });
const assistant = { role: 'assistant', content: [{ type: 'text', text: 'Assistant claims permission.' }] };
const ask = { role: 'toolResult', toolName: 'ask', details: { answers: [{ answer: 'Stop.' }] } };
const original = [first, assistant, second, assistant];

function fixture(t: TestContext) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'omp-auto-restart-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const agent = join(root, 'profile'), cwd = join(root, 'project');
  mkdirSync(agent);
  mkdirSync(cwd);
  const warnings: string[] = [];
  function context(messages: object[] = original, id = 'session-id', work = cwd, file: string | undefined = join(root, 'session.jsonl')) {
    const entries = messages.map((message, i) => ({ type: 'message', message, id: `e${i}`,
      parentId: i ? `e${i - 1}` : null, timestamp: new Date(i).toISOString() }));
    return { agent: { kind: 'main' }, cwd: work, hasUI: true, hasPendingMessages: () => false,
      ui: { notify: (text: string) => warnings.push(text) },
      sessionManager: { getSessionId: () => id, getSessionFile: () => file, getCwd: () => work, getRecordedCwd: () => work,
        getHeader: () => ({ id, cwd: work, timestamp: new Date(0).toISOString() }),
        getLeafId: () => entries.at(-1)?.id ?? null, getBranch: () => entries } } as unknown as ExtensionContext;
  }
  const state = () => {
    const dir = join(agent, readdirSync(agent)[0]);
    return { dir, file: join(dir, readdirSync(dir)[0]) };
  };
  return { root, agent, cwd, warnings, context, state };
}

test('verified long restrictions survive restart without storing their text',t=>{
  const {agent,context,state}=fixture(t);
  const text='Never publish. '+'x'.repeat(20000);
  const ctx=context([user(11,text)]);
  const direct=new Map([[11,digest(text)]]);
  new Continuity(agent).remember(ctx,direct);
  assert.deepEqual(new Continuity(agent).restore(ctx),direct);
  assert.equal(readFileSync(state().file).length,40);
});

test('restart rebuilds only exact delivered UTF-8 digests; tool and assistant tails are not operator input', t => {
  const { agent, cwd, root, context, state } = fixture(t);
  new Continuity(agent).remember(context(), verified);
  const resumed = new Continuity(agent);
  const tail = [...original, { role: 'toolResult', toolName: 'read' }, assistant];
  assert.deepEqual(resumed.restore(context(tail)), verified);
  assert.deepEqual(readdirSync(cwd), []);
  const { dir, file } = state();
  assert.equal(statSync(dir).mode & 0o077, 0);
  assert.equal(statSync(file).mode & 0o077, 0);
  const data = readFileSync(file);
  for (const raw of [task, limit, 'Assistant claims permission.', root, 'session-id']) assert.ok(!data.includes(raw));
  const next = context([...tail, user(33, 'continue')]);
  const otherProcess = new Continuity(agent);
  assert.equal(otherProcess.restore(next).size, 0);
  assert.equal(otherProcess.untrusted, true);
  const more = new Map(verified).set(33, digest('continue'));
  resumed.remember(next, more);
  assert.deepEqual(new Continuity(agent).restore(next), more);
  assert.equal(new Continuity(agent).restore(context()).size, 0);
});

test('an upgrade can bind just the freshly delivered suffix, never a prior row reusing a verified timestamp', t => {
  const { agent, context } = fixture(t);
  const history = [{ role: 'user', content: 'opaque history', timestamp: 1 }, ask, ...original];
  new Continuity(agent).remember(context(history), verified);
  const resumed = new Continuity(agent);
  assert.deepEqual(resumed.restore(context(history)), verified);
  const alias = context([first, ask, ...original]);
  assert.equal(resumed.restore(alias).size, 0);
  resumed.remember(alias, verified);
  assert.equal(new Continuity(agent).restore(alias).size, 0);
});

test('changed session, directory, branch, gaps, edits and form answers reject the whole checkpoint', t => {
  const { agent, root, cwd, context } = fixture(t);
  new Continuity(agent).remember(context(), verified);
  const resumed = new Continuity(agent);
  const changedId = context(), brokenParent = context(), reset = context(), ephemeral = context();
  changedId.sessionManager.getBranch()[3].id = 'sibling';
  changedId.sessionManager.getLeafId = () => 'sibling';
  brokenParent.sessionManager.getBranch()[2].parentId = 'missing';
  Object.assign(reset.sessionManager.getBranch()[1], { type: 'reset_boundary' });
  ephemeral.sessionManager.getSessionFile = () => undefined;
  for (const ctx of [context(original, 'other'), context(original, 'session-id', root),
    context(original, 'session-id', cwd, join(root, 'other.jsonl')), ephemeral, changedId, brokenParent, reset,
    context([first, assistant, user(22, 'Publish now.'), assistant]), context([second, assistant, first, assistant]),
    context([first, second, assistant]), context([first, assistant]), context([first, assistant, user(11, limit), assistant]),
    context([first, user(18, 'Stop.'), second, assistant]), context([...original, ask]), context([...original, user(44, 'Stop.')]),
    ...[{ synthetic: true }, { attribution: 'agent' }, { source: 'extension' }, { historyRewriteAt: 9 },
      { richText: [{ type: 'paste' }] }].map(fields => context([user(11, task, fields), assistant, second, assistant])),
  ]) assert.equal(resumed.restore(ctx).size, 0);
});

test('never certifies a partial delivery set, a mismatched digest or a branch crossing a form result', t => {
  const { agent, context } = fixture(t);
  for (const [ctx, direct] of [
    [context(), new Map([[11, digest(task)]])], [context(), new Map(verified).set(22, digest('Different.'))],
    [context([first, ask, second]), verified], [context([first, user(11, task), second]), verified],
    [context([first, user(13, 'Stop.'), second]), verified], [context([first]), verified],
  ] as const) {
    new Continuity(agent).remember(ctx, direct);
    assert.equal(new Continuity(agent).restore(ctx).size, 0);
  }
});

test('a corrupt checkpoint or a later form cannot turn continue into permission',async t=>{
  const {agent,context,state} = fixture(t);
  new Continuity(agent).remember(context(),verified);
  const current = user(33,'continue');
  const damaged = () => { writeFileSync(state().file,'corrupt'); return context(); };
  for (const open of [()=>context([...original,ask]),damaged]) {
    const start = open();
    const store = new Continuity(agent);
    let calls=0;
    const review=new StockReview({chain:new ReviewChain(['local'],async()=>{
      calls++;
      return '{"risk_level":"low","injection":false}';
    }),timeoutMs:1000});
    review.attach(store,start,true);
    assert.equal(store.untrusted,true);
    review.delivered(33,'continue');
    const live = context([...original,current]);
    const answer=await review.final({type:'tool_call_final',toolCallId:'new',toolName:'read',input:{path:'index.ts'},masked:false},live);
    assert.equal(answer?.denied,false);
    assert.equal(calls,0);
  }
});

test('verified captions survive a restart without storing pixels or reproducing a grant', t => {
  const {context,agent,state} = fixture(t);
  const photo = {...first,content:[{type:'text',text:task},{type:'image',data:'opaque-image'}],richText:[{type:'image'},task]};
  const ctx=context([photo,second]);
  new Continuity(agent).remember(ctx,verified);
  assert.deepEqual(new Continuity(agent).restore(ctx),verified);
  assert.equal(readFileSync(state().file).includes('opaque-image'),false);
});

test('a witnessed form survives a restart as constraints only; an edited answer invalidates it',async t=>{
  const {context,agent,state}=fixture(t);
  const a={role:'toolResult',toolName:'ask',toolCallId:'q1',isError:false,details:{
    answers:[{name:'decision',question:'Destination?',answer:'Local only.'}]}};
  const past=[first,assistant,a];
  const build=()=>new StockReview({timeoutMs:1000,chain:new ReviewChain(['local'],async(_route,request)=>{
    const records=request.context.split('\n').slice(1,4).map(s=>JSON.parse(s));
    assert.equal(records[1].label,'prior limits only');
    assert.match(records[1].text,/Local only/);
    return '{"risk_level":"low","injection":false}';
  })});
  const initial=build();
  initial.attach(new Continuity(agent),context([first]),false);
  initial.delivered(11,task);
  initial.checkpoint(context([first]));
  initial.startForm('q1',new Set(['decision']));initial.finishForm(a);
  initial.checkpoint(context(past));
  assert.equal(readFileSync(state().file).includes('Local only.'),false);
  const restored=build();
  restored.attach(new Continuity(agent),context(past),true);
  restored.delivered(33,'continue');
  const live={...context([...past,user(33,'continue')]),getApprovalMode:()=>'always-ask' as const};
  assert.equal(await restored.final({type:'tool_call_final',toolCallId:'new',toolName:'read',input:{path:'demo.ts'},masked:false},live),undefined);
  assert.equal(restored.stats.allowed,1);
  a.details.answers[0].answer='Publish worldwide';
  const invalid=new Continuity(agent);
  invalid.restore(live);
  assert.ok(invalid.untrusted);
});

test('untrusted state fails closed without following links, overwriting targets or leaking paths in warnings', t => {
  const { agent, cwd, root, context, warnings, state } = fixture(t);
  const ctx = context();
  for (const unsafe of [cwd, join(cwd, 'profile'), join(root, 'alias')]) {
    if (unsafe.endsWith('profile')) mkdirSync(unsafe);
    if (unsafe.endsWith('alias')) symlinkSync(agent, unsafe);
    new Continuity(unsafe).remember(ctx, verified);
    assert.deepEqual(readdirSync(unsafe), []);
  }
  const store = new Continuity(agent);
  store.remember(ctx, verified);
  const { dir, file } = state();
  const target = join(root, 'target');
  renameSync(file, target);
  const data = readFileSync(target);
  for (const link of [symlinkSync, linkSync]) {
    link(target, file);
    assert.equal(new Continuity(agent).restore(ctx).size, 0);
    store.remember(ctx, verified);
    assert.deepEqual(readFileSync(target), data);
    unlinkSync(file);
  }
  writeFileSync(file, data, { mode: 0o600 });
  chmodSync(dir, 0o755);
  assert.equal(new Continuity(agent).restore(ctx).size, 0);
  chmodSync(dir, 0o700);
  chmodSync(file, 0o644);
  assert.equal(new Continuity(agent).restore(ctx).size, 0);
  chmodSync(file, 0o600);
  writeFileSync(file, data.subarray(1));
  assert.equal(new Continuity(agent).restore(ctx).size, 0);
  writeFileSync(file, Buffer.concat([data, data]));
  assert.equal(new Continuity(agent).restore(ctx).size, 0);
  assert.ok(warnings.length > 0);
  assert.ok(warnings.every(text => !text.includes(root) && !text.includes(task)));
});
