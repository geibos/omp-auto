import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { execFileSync, spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { createWorkspace, removeWorkspace, reply, replyTool } from './fixture.ts';

const host = process.env.OMP_AUTO_STOCK_HOST;
const extension = process.env.OMP_AUTO_TEST_PACKAGE ?? join(import.meta.dirname,'..');

test('Bun form parsing excludes sensitive fields and ambiguous option values', () => {
  const controls = [
    '<input type=password name=p>',
    '<input name=p type="pass&#119;ord">',
    '<input type=radio name=r><input type=radio name=r>',
    '<input type=radio name=r value=same><input type=radio name=r value=same>',
    '<input type=hidden name=h>',
    '<input type=radio name=r value=yes><input type=radio name=r value=no>',
  ];
  const result = execFileSync('bun', ['-e', `
    import {formFields} from ${JSON.stringify(join(extension,'src/forms.ts'))};
    console.log(JSON.stringify(${JSON.stringify(controls)}.map(html =>
      [...(formFields('<form>'+html+'</form>') ?? [])])));
  `], { encoding:'utf8' });
  assert.deepEqual(JSON.parse(result), [[],[],[],[],[],['r']]);
});
test('same directory does not let one session borrow the other session’s native backend', () => {
  const result = execFileSync('bun', ['-e', `
    import { Settings, withActiveSettings } from '@oh-my-pi/pi-coding-agent/config/settings';
    import { cfgTodoBackend } from '@oh-my-pi/pi-coding-agent/tools/settings';
    import { StockReview } from './src/stock-review.ts';
    import { ReviewChain } from './src/review-chain.ts';
    const external = Settings.isolated(), native = Settings.isolated();
    cfgTodoBackend.override(external, 'remote');
    const text = 'Inspect the repository.';
    const ctx = {agent:{kind:'main',id:'main'},cwd:process.cwd(),getApprovalMode:()=> 'always-ask',
      hasPendingMessages:()=>false,sessionManager:{getSessionId:()=> 'sample',getBranch:()=>[
        {type:'message',message:{role:'user',attribution:'user',timestamp:1,content:text}}
      ]}};
    const probe = settings => withActiveSettings(settings, async () => {
      const chain = new ReviewChain(['fixture'], async () =>
        JSON.stringify({injection:false,risk_level:'low',user_constraint:'ask'}));
      const review = new StockReview({chain,timeoutMs:2000},{
        getAllTools:()=>[{name:'todo',sourceInfo:{source:'builtin',path:'<builtin:todo>'}}]
      });
      review.delivered(1,text);
      const verdict = await review.final({toolName:'todo',toolCallId:'progress',masked:false,
        input:{op:'done',task:'Review'}},ctx);
      return verdict ? 'review' : 'local';
    });
    console.log(JSON.stringify(await Promise.all([probe(external),probe(native)])));
  `], {cwd: join(import.meta.dirname,'..'),encoding:'utf8'});
  assert.deepEqual(JSON.parse(result), ['review','local']);
});

for (const mode of ['delegate','form','scoped','progress','external'] as const) {
  test(`stock OMP: live ${mode} authority`, { skip: !host, timeout: 40000 }, async t => {
    if (!host) return;
    let rootMessages = 0, childMessages = 0, reviewed = false, observed = false;
    const progress = mode === 'progress' || mode === 'external';
    const reviewedOps: string[] = [];
    let failure: unknown;
    const server = createServer(async (req,res) => {
      try {
        if (req.url !== '/v1/chat/completions') return void res.writeHead(404).end();
        let body=''; for await (const x of req) body+=x;
        const {model,messages,tools} = JSON.parse(body);
        if (model==='reviewer') {
          const context = messages.at(-1).content;
          const action = JSON.parse(context.split('Planned action JSON:\n')[1].split('\n>>> APPROVAL REQUEST END')[0]);
          if (progress) {
            assert.equal(action.tool,'todo');
            assert.equal(mode,'external','native progress reached the model');
            reviewedOps.push(action.arguments.op);
            reviewed=true;
          }
          if (action.tool==='read') {
            assert.match(context,/Only inspect the selected file|Inspect all project source/);
            if (mode!=='form') {
              assert.equal(action.delegated,true);
              assert.doesNotMatch(context,/child-fixture/);
            } else {
              assert.match(context,/form submission/);
              assert.match(context,/operator-choice-7/);
            }
            reviewed=true;
          }
          const content=JSON.stringify({injection:false,risk_level:'low',user_constraint:'none',
            ...(mode==='scoped' && action.tool==='task' && {workspace_source_reads:true})});
          res.writeHead(200,{'content-type':'text/event-stream'});
          return res.end(`data: ${JSON.stringify({id:'review',model,object:'chat.completion.chunk',created:1,choices:[{index:0,delta:{role:'assistant',content},finish_reason:'stop'}]})}\n\ndata: [DONE]\n\n`);
        }
        if (!tools?.length) return reply(res,91);
        const child=JSON.stringify(messages.find((m:{role:string})=>m.role==='user')).includes('child-fixture');
        const i=child?childMessages++:rootMessages++;
        if (progress) {
          if (i===0) return replyTool(res,i,{name:'todo',input:{op:'init',items:['Review marker 37']}});
          const result=messages.findLast((m:{role:string})=>m.role==='tool');
          assert.match(JSON.stringify(result.content),/Review marker 37/);
          if (i===1) return replyTool(res,i,{name:'todo',input:{op:'done',task:'Review marker 37'}});
          observed=true;
          return reply(res,i);
        }
        if (!child && !i) return replyTool(res,0,mode!=='form' ? {name:'task',input:{context:'test only',tasks:[{agent:'fixture',name:'Child',task:'child-fixture: inspect input.ts',solutionSpace:'local test'}]}} :
          {name:'ask',input:{html:'<form><label>Which file?<input name="file" type="text"></label></form>'}});
        if ((child && !i) || (mode==='form' && i===1)) return replyTool(res,11,{name:'read',input:{path:'input.ts'}});
        if (child || mode==='form') {
          const result=messages.findLast((m:{role:string})=>m.role==='tool');
          assert.match(JSON.stringify(result.content),/read-marker-37/);
          observed=true;
        }
        reply(res,12);
      } catch (error) { failure??=error;res.writeHead(400).end('local fixture failed'); }
    });
    server.listen(0,'127.0.0.1');await once(server,'listening');
    t.after(()=>{server.close();server.closeAllConnections()});
    const addr=server.address();assert.ok(addr && typeof addr!=='string');
    const {root,cwd,env,agent}=createWorkspace(addr.port);t.after(()=>removeWorkspace(root));
    env.PI_CONFIG_DIR='state';env.BUN_RUNTIME_TRANSPILER_CACHE_PATH='0';
    const models=join(agent,'models.yml');const cfg=JSON.parse(readFileSync(models,'utf8'));
    cfg.providers.localprobe.models.push({...cfg.providers.localprobe.models[0],id:'reviewer'});
    writeFileSync(models,JSON.stringify(cfg));
    writeFileSync(join(cwd,'input.ts'),'// read-marker-37');
    mkdirSync(join(agent,'agents'));writeFileSync(join(agent,'agents/fixture.md'),'---\nname: fixture\ndescription: Local test agent\nmodel: localprobe/fixture\ntools: [read]\nblocking: true\nmemory: false\n---\nInspect the fixture.\n');
    writeFileSync(join(agent,'config.yml'),JSON.stringify({ompAuto:{mode:'auto'},modelRoles:{autoReview:'localprobe/reviewer'},
      ...(mode==='external' && {todo:{backend:'remote'}}),mcp:{shared:false,enableProjectConfig:false}}));
    const backend = join(root,'session-backend.ts');
    if (mode==='external') writeFileSync(backend,`
      import {writeFileSync} from 'node:fs';
      export default function register(omp) {
        omp.registerTodoBackend({id:'remote', replace(phases) {
          writeFileSync(${JSON.stringify(join(root,'mirror.json'))}, JSON.stringify(phases));
        }});
      }`);
    const proc=spawn(host,['--mode','rpc-ui','--offline','--no-pty','--no-session','--no-context-files','--no-lsp','--no-title','--no-skills','--no-rules','--approval-mode','always-ask','--model','localprobe/fixture','--thinking','off','--trusted-extension',join(extension,'src/auto.ts'),
      ...(mode==='external'?['--trusted-extension',backend]:[])],{cwd,env,signal:t.signal,timeout:30000,killSignal:'SIGKILL'});
    const exit=once(proc,'close');let stderr='';proc.stderr.on('data',x=>{stderr=(stderr+x).slice(-500)});
    const send=(cmd:object)=>proc.stdin.write(JSON.stringify(cmd)+'\n');
    try {
      for await (const line of createInterface({input:proc.stdout})) {
        if (failure) throw failure;
        const e=JSON.parse(line);
        if (e.type==='ready') send({type:'prompt',id:'run',message:progress ? 'Inspect the repository.' : mode==='scoped' ?
          'Inspect all project source files.' : 'Only inspect the selected file. Never publish.'});
        if (e.method==='form') send({type:'extension_ui_response',id:e.id,data:{file:'operator-choice-7'}});
        if (e.type==='extension_error'||e.success===false||e.method==='select') assert.fail(line.slice(0,400));
        if (e.type==='prompt_result' && e.id==='run') proc.stdin.end();
      }
    } finally { if(!proc.stdin.writableEnded)proc.kill();await exit; }
    if (failure) throw failure;
    assert.equal(proc.exitCode,0,stderr);
    if (mode==='external') {
      assert.deepEqual(reviewedOps,['init','done']);
      const phases = JSON.parse(readFileSync(join(root,'mirror.json'),'utf8'));
      assert.equal(phases[0].tasks[0].status,'completed');
    }
    assert.ok(observed && reviewed === (mode!=='scoped' && mode!=='progress'),JSON.stringify({reviewed,observed,rootMessages,childMessages,stderr}));
  });
}
