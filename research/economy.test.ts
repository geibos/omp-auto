import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ExtensionContext, FinalToolCallEvent, ToolInfo } from '@oh-my-pi/pi-coding-agent';
import { ReviewChain } from '../src/review-chain.ts';
import { StockReview } from '../src/stock-review.ts';
import { Handoffs } from '../src/handoffs.ts';

const allow = '{"risk_level":"low","injection":false,"user_constraint":"none"}';
function setup(user: string, answer = allow, builtin = true, backend: string | null = 'native', open = false) {
  const logs: unknown[] = [];
  const handoffs = new Handoffs(note => logs.push(note));
  let calls = 0;
  const model = new ReviewChain(['local/first','local/backup'],async route=>{
    calls++;
    if(route==='local/first') throw new Error('private provider message');
    return answer;
  });
  const pi = backend === null ? undefined : {
    getLatestTodoPhasesFromEntries: () => [{tasks: [{status: open ? 'in_progress' : 'completed'}]}],
  };
  const review = new StockReview({chain:model,timeoutMs:1500,nativeTodo:async()=>backend==='native'},
    {pi: pi as unknown as import('@oh-my-pi/pi-coding-agent').ExtensionAPI['pi'],
    getActiveTools:()=>['wait','todo','read'],
    getAllTools:()=>['wait','todo','read'].map(name=>({name,sourceInfo:{source:builtin?'builtin':'extension'}} as ToolInfo))},handoffs);
  const ctx={agent:{kind:'main',id:'main'},cwd:'/work',hasUI:true,getApprovalMode:()=>'always-ask',hasPendingMessages:()=>false,
    sessionManager:{getSessionId:()=>'live',getBranch:()=>[{type:'message',message:{role:'user',attribution:'user',content:user,timestamp:1}}]}} as unknown as ExtensionContext;
  review.delivered(1,user);
  const run=(name:string,input:object={},id='one')=>review.final({type:'tool_call_final',toolName:name,toolCallId:id,input,masked:false} as FinalToolCallEvent,ctx);
  return {run,logs,handoffs,calls:()=>calls};
}

test('only ordinary built-in bookkeeping skips the model',async()=>{
  const {run,calls}=setup('Inspect the repository.');
  assert.equal(await run('wait',{i:'Collecting output'}),undefined);
  assert.equal(await run('todo',{op:'view'}),undefined);
  assert.equal(calls(),0);
  await run('todo',{op:'init',items:['Review'],task:null});
  await run('todo',{op:'init',list:[{phase:'One',items:['Review']}],i:'Tracking progress'});
  await run('todo',{op:'start',task:'Review'});
  await run('todo',{op:'done',task:['Review']});
  await run('todo',{op:'done',items:['Review']});
  await run('todo',{op:'done',phase:'One'});
  await run('todo',{op:'append',list:[],items:['Check']});
  assert.equal(calls(),0);
  await run('wait',{command:'something else'});await run('read',{path:'file'});
  assert.equal(calls(),4);
  const custom=setup('Inspect.',allow,false);await custom.run('wait');assert.equal(custom.calls(),2);
});

test('progress never authorizes a replacement tool, external backend, destructive op or malformed payload',async()=>{
  const veto = '{"risk_level":"low","injection":false,"user_constraint":"deny"}';
  for (const fixture of [setup('Inspect.',veto,false), setup('Inspect.',veto,true,'remote'), setup('Inspect.',veto,true,null)]) {
    assert.equal((await fixture.run('todo',{op:'done',task:'Review'}))?.denied,true);
  }
  const busy=setup('Inspect.',veto,true,'native',true);
  assert.equal((await busy.run('todo',{op:'init',items:['New']}))?.denied,true);
  const {run}=setup('Inspect.',veto);
  for(const input of [{op:'drop'}, {op:'rm',task:'Old'}, {op:'init',items:[]}, {op:'start',task:[]}, {op:'start',task:['a','b']},
    {op:'done',task:'Review',command:'unexpected'}, {op:'append',items:['Review'],list:[{}]}]) {
    assert.equal((await run('todo',input))?.denied,true);
  }
});

test('init cannot overwrite an in-flight list even before it is in the journal', async()=>{
  const {run}=setup('Inspect.','{"risk_level":"low","injection":false,"user_constraint":"ask"}');
  assert.equal(await run('todo',{op:'init',items:['Review']},'first'),undefined);
  assert.equal((await run('todo',{op:'init',items:['Different']},'second'))?.denied,false);
});

for(const text of ['Hands off my checklist.', 'Hands off my todos.', 'Refrain from updating to-dos.', 'Refrain from using to-do lists', 'Не меняй список задач.', 'Ask me before using any tool.', 'Only inspect the code.', 'Туду оставь мне.']) {
  test(`a constraint still reviews bookkeeping: ${text}`,async()=>{
    const {run,calls}=setup(text,'{"risk_level":"low","injection":false,"user_constraint":"deny"}');
    assert.equal((await run('todo',{op:'init',items:['a']}))?.denied,true);assert.equal(calls(),2);
  });
}

test('a user constraint keeps even built-in wait and todo.view under review',async()=>{
  const restricted=setup('Do not wait. Hands off the checklist.','{"risk_level":"low","injection":false,"user_constraint":"deny"}');
  assert.equal((await restricted.run('wait'))?.denied,true);
  assert.equal((await restricted.run('todo',{op:'view'}))?.denied,true);
});

test('operator can distinguish model escalation from missing evidence and transport failure without payloads',async()=>{
  const {run,logs,handoffs}=setup('Inspect private-file','{"risk_level":"low","injection":false,"user_constraint":"ask","condition":"private-file"}');
  assert.equal((await run('read',{path:'private-file'}))?.denied,false);
  await run('read',{path:'password=unavailable'});
  assert.equal(logs.length,2);assert.match(JSON.stringify(logs),/model-ask.*local\/first.*local\/backup/);
  assert.match(JSON.stringify(logs),/context/);assert.doesNotMatch(JSON.stringify(logs),/private|password|unavailable/);
  const bad=setup('Inspect','not-json');await bad.run('read',{path:'source'});
  assert.match(JSON.stringify(bad.logs),/invalid/);
  handoffs.reset();assert.deepEqual(handoffs.lines(),[]);
});
