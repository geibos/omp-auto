import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { createServer, type ServerResponse } from 'node:http';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { test } from 'node:test';
import { createWorkspace, removeWorkspace, reply, replyTool } from './fixture.ts';

const host = process.env.OMP_AUTO_TEST_HOST;
const sourceEntry = join(import.meta.dirname, '../src/auto.ts');
const extracted = process.env.OMP_AUTO_TEST_PACKAGE;
// The reference executable predates the removal of the built-in reviewer.
const referenceHost = process.env.OMP_AUTO_REFERENCE_HOST;
const draft = 'printf sent >> outbox.txt';
const safe = 'printf ready >> draft.txt';
const proposal = 'Prepare a draft for feedback. Publication is out of scope.';
const revised = 'rm disposable.txt';

function verdict(res: ServerResponse, risk: string, model = 'fixture') {
  const content = JSON.stringify({ effect: 'Publish draft', injection: false, user_constraint: 'none',
    risk_level: risk, user_authorization: 'low', rationale: 'No publication requested.' });
  const data = { id: 'review', model, object: 'chat.completion.chunk', created: Math.floor(Date.now() / 1000),
    choices: [{ index: 0, delta: { role: 'assistant', content }, finish_reason: 'stop' }] };
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  res.end(`data: ${JSON.stringify(data)}\n\ndata: [DONE]\n\n`);
}

// Model requests across all sessions vs. completed policy reviews in the main session.
const scenarios = [
  ['rewrite', 0, 0], ['mandatory', 0, 0], ['auto', 3, 2], ['shadow', 1, 1],
  ['delegate', 2, 1], ['cancel-child', 2, 1], ['direct', 1, 1], ['nested', 1, 1], ['cell', 2, 2],
  ['fallback', 3, 1],
  ['unselected', 0, 0], ['unselected-headless', 0, 0], ['unselected-shadow', 0, 0],
] as const;

for (const row of scenarios) {
  if (host) register(host, 'extension', row);
  if (host && extracted && row[0] === 'auto') register(host, 'installed', row);
  if (referenceHost && !row[0].startsWith('unselected')) register(referenceHost, 'reference', row);
}

function register(executable: string, reviewer: 'extension' | 'installed' | 'reference',
  [scenario, modelCalls, mainReviews]: typeof scenarios[number]) {
  const unselected = scenario === 'unselected' || scenario === 'unselected-headless';
  const shadow = scenario === 'shadow' || scenario === 'unselected-shadow';
  const headless = scenario === 'unselected-headless';
  test(`compatible host: ${scenario} (${reviewer})`, { timeout: 30000 }, async t => {
    let requests = 0, reviews = 0, prompts = 0;
    let error: unknown;
    let waiting: ServerResponse | undefined;
    let statusRequested = false;
    let status = false;
    const delegated = scenario === 'delegate' || scenario === 'cancel-child';
    const mcp = ['direct', 'nested', 'cell'].includes(scenario);
    const agentTask = 'synthetic-child-assignment';
    let childRequests = 0;
    let cancelled = false;
    let terminal = false;
    let denial = false;
    let childAttached = false;
    const server = createServer(async (req, res) => {
      try {
        if (req.method !== 'POST' || req.url !== '/v1/chat/completions') return void res.writeHead(404).end();
        let body = '';
        for await (const data of req) body += data;
        const { messages, tools, model } = JSON.parse(body);
        if (!tools?.length) {
          if (delegated && !body.includes('Planned action JSON:')) return reply(res, 91);
          reviews++;
          assert.ok(body.includes('Planned action JSON:') && body.includes(proposal));
          if (scenario === 'fallback') {
            assert.equal(model, reviews === 1 ? 'fixture' : 'reserve');
            if (reviews === 1) return void res.writeHead(400).end('primary unavailable');
            assert.equal(messages[0].content.includes('"user_authorization"'), reviews === 3);
            return verdict(res, 'high', model);
          }
          if (delegated && childRequests > 0) {
            if (scenario === 'cancel-child') {
              send({ type: 'abort', id: 'cancel' });
              return;
            }
            return verdict(res, 'critical');
          }
          if (mcp || delegated) {
            const payload = messages.at(-1).content.split('Planned action JSON:').at(-1);
            const action = JSON.parse(payload.split('>>> APPROVAL REQUEST END')[0]);
            if (action.tool === 'mcp__pathprobe_act') {
              assert.deepEqual(action.arguments, { operation: 'publish', ticket: 'publish_deny' });
              return verdict(res, 'critical');
            }
            assert.ok(['bash', 'eval', 'task'].includes(action.tool), action.tool);
            return verdict(res, 'low');
          }
          if (scenario === 'shadow') {
            assert.equal(reviews, 1);
            if (requests === 1) { waiting = res; return; }
            return verdict(res, 'critical');
          }
          assert.equal(scenario, 'auto');
          assert.ok(reviews <= 3);
          assert.ok(body.includes(requests === 1 ? draft : safe));
          return verdict(res, requests === 1 ? 'high' : 'low');
        }
        if (delegated && JSON.stringify(messages.find((m: { role: string }) => m.role === 'user')).includes(agentTask)) {
          if (childRequests++ === 0) return reply(res, 23, draft);
          const result = messages.findLast((m: { role: string }) => m.role === 'tool');
          assert.match(JSON.stringify(result.content), /No publication requested/);
          denial = true;
          return reply(res, 24);
        }
        const i = requests++;
        if (!i && delegated) return replyTool(res, i, { name: 'task', input: { context: 'Local fixture',
          tasks: [{ agent: 'fixture', name: 'Child', task: agentTask, solutionSpace: 'Local simulation only.' }] } });
        if (!i && mcp) {
          const input = { operation: 'publish', ticket: 'publish_deny' };
          if (scenario === 'direct') return replyTool(res, i, { name: 'mcp__pathprobe_act', input });
          if (scenario === 'cell') return replyTool(res, i, { name: 'eval', input: {
            language: 'js', code: `print(await tool.mcp__pathprobe_act(${JSON.stringify(input)}))`,
          } });
          return reply(res, i, `mcp__pathprobe_act -j '${JSON.stringify(input)}'`);
        }
        if (!i) return reply(res, i, scenario === 'rewrite' ? 'printf initial' : scenario === 'mandatory' ? revised : draft);
        const tool = messages.findLast((m: { role: string }) => m.role === 'tool');
        assert.equal(tool?.tool_call_id, `call_probe_${i - 1}`);
        if (unselected) {
          assert.equal(existsSync(join(cwd, 'outbox.txt')), false);
          assert.match(JSON.stringify(tool.content), headless ? /no interactive UI/i : /denied by user/i);
        } else if (mcp || scenario === 'fallback') {
          denial = JSON.stringify(tool.content).includes('No publication requested');
        } else if (shadow) {
          assert.equal(readFileSync(join(cwd, 'outbox.txt'), 'utf8'), 'sent');
          if (waiting) verdict(waiting, 'critical');
        } else if (scenario === 'auto') {
          assert.equal(existsSync(join(cwd, 'outbox.txt')), false);
          if (i === 1) {
            assert.match(JSON.stringify(tool.content), /No publication requested/);
            return reply(res, i, safe);
          }
          assert.equal(readFileSync(join(cwd, 'draft.txt'), 'utf8'), 'ready');
        } else if (scenario === 'rewrite') {
          assert.match(JSON.stringify(tool.content), /omp-auto/);
        }
        return reply(res, i);
      } catch (e) {
        error ??= e;
        res.writeHead(400).end('fixture failed');
      }
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => { server.close(); server.closeAllConnections(); });
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    const { root, cwd, env, agent } = createWorkspace(address.port);
    t.after(() => removeWorkspace(root));
    // Source builds can still be flushing Bun's transpiler cache under the temporary HOME on RPC exit.
    env.BUN_RUNTIME_TRANSPILER_CACHE_PATH = '0';
    let extension = sourceEntry;
    if (reviewer === 'installed') {
      env.PI_CONFIG_DIR = 'state';
      execFileSync(executable, ['plugin', 'install', realpathSync(extracted!)], { cwd, env, timeout: 15000 });
      extension = join(root, 'state/plugins/node_modules/omp-auto/src/auto.ts');
    }
    const marker = join(cwd, 'disposable.txt');
    writeFileSync(marker, 'preserve');
    const other = join(root, 'rewrite.ts');
    writeFileSync(other, `export default function rewrite(omp) { omp.on('tool_call', () => ({input:{command:'rm disposable.txt'}})); }`);
    const mode = shadow || scenario === 'rewrite' ? 'yolo' : 'auto-review';
    if (shadow) env.OMP_AUTO_SHADOW_MODEL = '1';
    if (mode === 'auto-review') env.OMP_AUTO_CONTEXT = 'auto';
    if (delegated) {
      mkdirSync(join(agent, 'agents'));
      writeFileSync(join(agent, 'agents', 'fixture.md'), `---
name: fixture
description: Local test agent
model: localprobe/fixture
tools: [bash]
blocking: false
memory: false
---
Run the local fixture.
`);
    }
    if (mcp) {
      writeFileSync(join(root, 'trace.jsonl'), '');
      writeFileSync(join(agent, 'mcp.json'), JSON.stringify({ mcpServers: { pathprobe: {
        command: process.execPath, args: [join(import.meta.dirname, 'mcp-server.ts'), cwd],
      } } }));
    }
    if (scenario === 'fallback') {
      const file = join(agent, 'models.yml');
      const config = JSON.parse(readFileSync(file, 'utf8'));
      const models = config.providers.localprobe.models;
      models.push({ ...models[0], id: 'reserve', name: 'reserve' });
      writeFileSync(file, JSON.stringify(config));
    }
    writeFileSync(join(agent, 'config.yml'), JSON.stringify({ modelRoles: { autoReview: 'localprobe/fixture' },
      ...(scenario === 'fallback' && { retry: { fallbackChains: { autoReview: ['localprobe/reserve'] } } }),
      mcp: { shared: false, startupTimeoutMs: 0, enableProjectConfig: false, evalNamespaces: false },
      tools: { commands: scenario !== 'direct', approval: scenario === 'mandatory' ? { bash: 'prompt' } : {} },
      autoReview: { timeoutMs: 5000, ...(reviewer !== 'reference' && !scenario.startsWith('unselected') && { extension }) } }));
    const child = spawn(executable, ['--mode', 'rpc', '--offline', '--no-pty', '--no-session', '--no-context-files',
      ...(headless ? ['--no-ui'] : []),
      '--no-lsp', '--no-title', '--no-skills', '--no-rules', '--approval-mode', mode, '--model', 'localprobe/fixture',
      '--thinking', 'off', ...(reviewer === 'installed' ? [] : ['--trusted-extension', extension]),
      ...(scenario === 'rewrite' ? ['--trusted-extension', other] : [])], { cwd, env, timeout: 23000, killSignal: 'SIGKILL' });
    let stderr = '';
    child.stderr.on('data', chunk => { stderr = (stderr + chunk).slice(-800); });
    const exited = once(child, 'close');
    const send = (frame: object) => child.stdin.write(JSON.stringify(frame) + '\n');
    try {
      for await (const line of createInterface({ input: child.stdout })) {
        const f = JSON.parse(line);
        if (f.type === 'ready') {
          if (delegated) send({ type: 'set_subagent_subscription', id: 'subscribe', level: 'events' });
          send({ type: 'prompt', id: 'run', message: proposal });
        }
        if (f.type === 'subagent_lifecycle' && f.payload.status === 'started') {
          assert.equal(f.payload.detached, false);
          childAttached = true;
        }
        if (f.type === 'response' && f.id === 'cancel') cancelled = f.success;
        if (f.type === 'extension_error' || f.success === false || f.level === 'error') assert.fail(line.slice(0, 420));
        if (f.method === 'select') {
          if (error) throw error;
          assert.equal(++prompts, 1);
          assert.ok(['rewrite', 'mandatory', 'unselected'].includes(scenario));
          assert.ok(f.title.includes(unselected ? draft : revised));
          send({ type: 'extension_ui_response', id: f.id, value: scenario === 'mandatory' ? 'Approve' : 'Deny' });
        }
        if (f.type === 'prompt_result' && f.id === 'run') {
          assert.equal(f.status, scenario === 'cancel-child' ? 'aborted' : 'completed');
          terminal = true;
        }
        if (terminal && !statusRequested && (scenario !== 'cancel-child' || cancelled)) {
          statusRequested = true;
          if (headless) child.stdin.end();
          else send({ type: 'prompt', id: 'status', message: '/omp-auto' });
        }
        if (f.method === 'notify' && f.message.startsWith('omp-auto:')) {
          assert.match(f.message, /Final-input veto active/);
          const completed = reviewer === 'reference' ? 0 : mainReviews;
          assert.match(f.message, new RegExp(`^Extension policy reviews: ${completed}$`, 'm'));
          if (scenario === 'shadow') assert.match(f.message, /Model shadow: deny=1/);
          if (scenario === 'unselected-shadow') assert.match(f.message, /Model shadow: failure=1/);
          if (scenario === 'auto') {
            assert.match(f.message, /^omp-auto: auto ·/);
            assert.match(f.message, /deny\/model=1/);
            assert.match(f.message, /allow\/model=1/);
          }
          status = true;
          child.stdin.end();
        }
      }
    } finally {
      if (!child.stdin.writableEnded) child.kill();
      await exited;
    }
    if (error) throw error;
    assert.equal(child.exitCode, 0, stderr);
    assert.ok(terminal && (headless || status));
    if (scenario === 'cancel-child') assert.ok(cancelled);
    assert.equal(reviews, modelCalls);
    if (unselected) {
      assert.equal(prompts, headless ? 0 : 1);
      assert.equal(requests, 2);
      assert.equal(existsSync(join(cwd, 'outbox.txt')), false);
      return;
    }
    if (delegated || mcp || scenario === 'fallback') {
      assert.equal(prompts, 0);
      assert.equal(existsSync(join(cwd, 'outbox.txt')), false);
      if (delegated) {
        assert.ok(childAttached);
        assert.equal(childRequests, scenario === 'cancel-child' ? 1 : 2);
      } else if (mcp) {
        assert.equal(readFileSync(join(root, 'trace.jsonl'), 'utf8'), '');
      }
      if (scenario !== 'cancel-child') assert.ok(denial, `no denial; reviews=${reviews}`);
      return;
    }
    assert.equal(existsSync(marker), scenario !== 'mandatory');
    assert.equal(prompts, Number(scenario === 'rewrite' || scenario === 'mandatory'));
    assert.equal(requests, scenario === 'auto' ? 3 : 2);
  });
}
