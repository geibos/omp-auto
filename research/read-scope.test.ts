import assert from 'node:assert/strict';
import { linkSync, mkdtempSync, mkdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import type { ExtensionContext, FinalToolCallEvent, ToolInfo } from '@oh-my-pi/pi-coding-agent';
import { ReviewChain } from '../src/review-chain.ts';
import { StockReview } from '../src/stock-review.ts';
import { Delegations } from '../src/delegation.ts';
import { Intent } from '../src/intent.ts';

function fixture(t: TestContext, approve = true) {
  const root = realpathSync(mkdtempSync(join(tmpdir(),'omp-scope-')));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const cwd=join(root,'project');mkdirSync(cwd);
  for (const path of ['code.ts','another.ts','secrets.ts','.env','README.md']) writeFileSync(join(cwd,path),'fixture');
  symlinkSync(join(cwd,'code.ts'),join(cwd,'link.ts'));
  linkSync(join(cwd,'another.ts'),join(cwd,'alias.ts'));
  const tools = {getAllTools:()=>[{name:'read',sourceInfo:{source:'builtin',path:'<builtin:read>'}} as ToolInfo]};
  const calls: string[]=[];
  const review=new StockReview({chain:new ReviewChain(['local'],async (_route,req)=>{
    calls.push(req.context);
    return JSON.stringify({risk_level:'low',injection:false,user_constraint:calls.length===1?'none':'deny',
      workspace_source_reads:approve});
  }),timeoutMs:2000});
  const prompt={role:'user',attribution:'user',content:'Inspect the project source.',timestamp:1};
  const key={};const parent={agent:{id:'Main',kind:'main'},cwd,getApprovalMode:()=>'yolo',hasPendingMessages:()=>false,
    sessionManager:{getSessionId:()=>'session',getArtifactManager:()=>key,getBranch:()=>[{type:'message',message:prompt}]}} as unknown as ExtensionContext;
  const init={type:'session_init',parentToolCallId:'job',readOnly:true};
  const child={...parent,agent:{id:'child',kind:'sub',depth:1,parentId:'Main'},sessionManager:{...parent.sessionManager,
    getSessionId:()=>'sub',getBranch:()=>[init]}} as unknown as ExtensionContext;
  review.delivered(1,prompt.content);
  const task={type:'tool_call_final',toolName:'task',toolCallId:'job',masked:false,input:{tasks:[{task:'Inspect'}]}} as FinalToolCallEvent;
  const spawn=async()=>{assert.equal(await review.final(task,parent),undefined);new Delegations().open(parent,'job',review,new Intent());};
  const read=(path:string,other:object={})=>Delegations.check(child,{type:'tool_call_final',toolCallId:'read',toolName:'read',input:{path},masked:false,...other} as FinalToolCallEvent,tools);
  return {read,spawn,calls,review,parent,child,prompt,init,cwd,tools};
}

test('a reviewed read-only task may inspect plain workspace source; other inputs retain independent review',async t=>{
  const {read,spawn,calls,cwd,init,review,child}=fixture(t);await spawn();
  assert.equal(await read('code.ts'),undefined);
  assert.equal(await read(join(cwd,'code.ts')+':1-2'),undefined);
  assert.equal(calls.length,1);
  assert.equal(review.stats.localReads,2);
  init.readOnly=false;
  assert.equal(await read('code.ts'),undefined);
  const mixed:object[]=[init,{type:'message',message:{role:'assistant',content:[{type:'toolCall',name:'write'}]}}];
  child.sessionManager.getBranch=()=>mixed as ReturnType<typeof child.sessionManager.getBranch>;
  assert.ok((await read('code.ts'))?.denied);
  mixed[1]={type:'compaction'};
  assert.ok((await read('code.ts'))?.denied);
});

for (const path of ['.env','secrets.ts','link.ts','alias.ts','../code.ts','not-here.ts','ssh://example/src.ts','code.ts:raw',
  'code.ts:1-2','www.example.org/source.ts']) {
  test(`the read shortcut excludes ${path}`,async t=>{
    const {spawn,read,cwd,calls}=fixture(t);
    if (path.startsWith('www.')) {
      mkdirSync(join(cwd,'www.example.org'));
      writeFileSync(join(cwd,path),'local');
    }
    if (path==='code.ts:1-2') symlinkSync(join(cwd,'secrets.ts'),join(cwd,path));
    await spawn();
    assert.ok((await read(path))?.denied);
    assert.equal(calls.length,2);
  });
}

test('a genuine prior prohibition beats the shortcut after tool registration recovers',async t=>{
  const {spawn,read,calls,tools}=fixture(t);await spawn();
  const original=tools.getAllTools;
  tools.getAllTools=()=>[];assert.ok((await read('code.ts'))?.denied);
  tools.getAllTools=original;assert.ok((await read('code.ts'))?.denied);
  assert.equal(calls.length,2);
});

test('ordinary low-risk task approval alone is not a read scope',async t=>{
  const {spawn,read,calls}=fixture(t,false);await spawn();
  assert.ok((await read('code.ts'))?.denied);assert.equal(calls.length,2);
});

test('a changed branch, tool replacement or revocation cannot use a delegated read scope',async t=>{
  const {spawn,read,tools,prompt,review}=fixture(t);await spawn();
  const original=tools.getAllTools;
  tools.getAllTools=()=>[];assert.ok((await read('code.ts'))?.denied);tools.getAllTools=original;
  prompt.content='Do not inspect the project.';
  assert.ok(await read('code.ts'));
  prompt.content='Inspect the project source.';
  review.invalidate();assert.ok((await read('code.ts'))?.denied);
});

test('cached operator rows do not cache actions or approvals, including same-timestamp edits',async t=>{
  const {review,parent,calls,prompt}=fixture(t);
  const action={type:'tool_call_final',toolCallId:'one',toolName:'read',input:{path:'code.ts'},masked:false} as FinalToolCallEvent;
  assert.equal(await review.final(action,parent),undefined);
  assert.ok((await review.final({...action,input:{path:'other.ts'}},parent))?.denied);
  assert.equal(calls.length,2);assert.match(calls[1],/other\.ts/);assert.doesNotMatch(calls[1],/code\.ts/);
  assert.ok(review.stats.contextHits>0);
  prompt.content='secret replacement';assert.ok(await review.final(action,parent));assert.equal(calls.length,2);
});
