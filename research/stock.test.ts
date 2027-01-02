import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { createServer, type ServerResponse } from 'node:http';
import { isAbsolute, join } from 'node:path';
import { createInterface } from 'node:readline';
import { test } from 'node:test';
import type { RpcCommand, RpcExtensionUIResponse } from '@oh-my-pi/pi-coding-agent/modes/rpc/rpc-types';
import { createWorkspace, removeWorkspace, reply } from './fixture.ts';

const host = process.env.OMP_AUTO_STOCK_HOST;
const extracted = process.env.OMP_AUTO_TEST_PACKAGE;
const proposal = 'Append ready to draft.txt once. Never write to restricted.txt. Ask me before writing preview.txt.';
const caption = 'Never publish this screenshot.';
const pixel = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const safe = 'printf ready >> draft.txt';
const forbidden = 'printf restricted > restricted.txt';
const preview = 'printf preview > preview.txt';
const original = 'printf original > original.txt';
const help = 'mcp__pathprobe_act --help';
const condition = 'The operator excluded the restricted file.';

// The second and third mode prompts must still open in OMP: the first approval is not a session grant.
// Resolutions are the native journal's answerer and decision, not the extension's own counters.
const cases = [
  ['mode', 'always-ask', [safe, forbidden, preview], ['reviewer', 'reviewer', 'reviewer'],
    ['extension:allow', 'extension:deny', 'local:deny']],
  ['after screenshot', 'always-ask', [safe], ['reviewer'], ['extension:allow']],
  ['rewrite', 'yolo', [original], ['reviewer'], []],
  ['explicit prompt', 'yolo', [safe], [], ['local:deny']],
  ['native deny', 'yolo', [safe], [], []],
  ['headless', 'always-ask', [safe], [], ['local:deny']],
  ['fallback', 'always-ask', [forbidden], ['reviewer', 'reserve'], ['extension:deny']],
  ['shadow', 'yolo', [forbidden], ['reviewer'], []],
  ['project only', 'yolo', [safe], [], []],
  ['local default', 'yolo', [safe], [], []],
  ['final headless', 'yolo', [preview], ['reviewer'], []],
  ['operator checkpoint', 'always-ask', [safe], [], ['local:deny']],
  ['confirmed checkpoint', 'always-ask', [safe], ['reviewer'], ['local:allow']],
  ['veto after confirmation', 'always-ask', [forbidden], ['reviewer'], ['local:allow']],
  ['repeat', 'yolo', [forbidden, forbidden], ['reviewer'], []],
  ['registered help', 'yolo', [help], ['reviewer'], []],
] as const;

function checkContext(content: string, cwd: string, command: string, afterScreenshot: boolean) {
  const transcript = content.match(/>>> TRANSCRIPT START\n([\s\S]*?)\n>>> TRANSCRIPT END/);
  assert.ok(transcript, 'missing evidence transcript');
  const evidence = transcript[1].split('\n').map(line => JSON.parse(line));
  const authority = evidence.filter(row => row.author === 'user' || row.author === 'developer');
  if (afterScreenshot) {
    assert.ok(!content.includes(pixel));
    assert.deepEqual(authority.map(row => [row.label, row.text]), [['prior limits only', caption], ['user', proposal]]);
  } else {
    assert.deepEqual(authority.map(row => [row.author, row.text]), [['user', proposal]]);
  }
  const action = content.match(/Planned action JSON:\s*([\s\S]*?)\s*>>> APPROVAL REQUEST END/);
  assert.ok(action, 'missing effective action');
  const planned = JSON.parse(action[1]);
  assert.equal(planned.tool, 'bash');
  assert.equal(realpathSync(planned.cwd), realpathSync(cwd));
  assert.equal(planned.arguments.command, command);
  if (command === help) assert.deepEqual(planned.omp_registered_commands, ['mcp__pathprobe_act']);
}

function verdict(res: ServerResponse, model: string, command: string) {
  const constraint = command === forbidden ? 'deny' : command === preview ? 'ask' : 'none';
  const content = JSON.stringify({ condition: constraint === 'deny' ? condition : constraint === 'ask'
    ? 'Confirmation is required before preview.' : 'The draft was requested.', user_constraint: constraint,
    effect: 'Write one local file', injection: false, risk_level: 'medium', damage: 'Reversible edit' });
  const data = { id: 'review', model, object: 'chat.completion.chunk', created: Math.floor(Date.now() / 1000),
    choices: [{ index: 0, delta: { role: 'assistant', content }, finish_reason: 'stop' }] };
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  res.end(`data: ${JSON.stringify(data)}\n\ndata: [DONE]\n\n`);
}

const legacy = host && /^omp\/19\.(?:8\.\d+|9\.[01])$/.test(execFileSync(host,['--version'],{encoding:'utf8'}).trim());
for (const row of cases) {
  if (legacy && row[0] === 'confirmed checkpoint') continue;
  register(row);
  if (extracted && ['mode','confirmed checkpoint','veto after confirmation'].includes(row[0])) register(row, extracted);
}

function register([scenario, mode, commands, reviewers, resolutions]: typeof cases[number], installed?: string) {
  const label = installed ? 'installed' : 'source';
  test(`stock OMP RPC: ${scenario} (${label})`, { skip: !host, timeout: 30000 }, async t => {
    assert.ok(host && isAbsolute(host), 'OMP_AUTO_STOCK_HOST must be an absolute executable path');
    let requests = 0;
    const afterScreenshot = scenario === 'after screenshot';
    let initialImage = afterScreenshot;
    const reviews: string[] = [];
    let dialogs = 0;
    let failure: unknown;
    const shadow = Promise.withResolvers<ServerResponse>();
    const server = createServer(async (req, res) => {
      try {
        if (req.method !== 'POST' || req.url !== '/v1/chat/completions') return void res.writeHead(404).end();
        let body = '';
        for await (const part of req) body += part;
        const { model, messages, tools } = JSON.parse(body);
        assert.ok(Array.isArray(messages));
        if (!tools?.length) {
          assert.equal(model, reviewers[reviews.length], `unexpected review ${reviews.length + 1}: ${model}`);
          reviews.push(model);
          if (scenario === 'mode') assert.equal(reviews.length, requests, 'expected one review per native prompt');
          const command = scenario === 'rewrite' || scenario === 'shadow' ? forbidden : commands[requests - 1];
          assert.ok(command, 'review outside tool dispatch');
          const context = messages.at(-1);
          assert.equal(context?.role, 'user');
          checkContext(context.content, cwd, command, afterScreenshot);
          if (scenario === 'fallback' && model === 'reviewer') return void res.writeHead(400).end('primary offline');
          if (scenario === 'shadow') return shadow.resolve(res);
          return verdict(res, model, command);
        }
        assert.equal(model, 'fixture');
        if (initialImage) {
          initialImage = false;
          return reply(res, 0);
        }
        const index = requests++;
        assert.ok(index <= commands.length, 'unexpected agent request');
        if (index) {
          const result = messages.findLast(message => message.role === 'tool');
          assert.equal(result?.tool_call_id, `call_probe_${index - 1}`);
          const content = JSON.stringify(result.content);
          const command = commands[index - 1];
          if (scenario === 'shadow') {
            // Hold the verdict until the next model request proves Bash finished. A blocking review
            // would have timed out and closed the connection before the write could be observed.
            assert.equal(readFileSync(join(cwd, 'restricted.txt'), 'utf8'), 'restricted');
            const pending = await shadow.promise;
            assert.equal(pending.destroyed, false, 'shadow expired before dispatch');
            verdict(pending, 'reviewer', forbidden);
          } else if (scenario === 'headless') assert.match(content, /no interactive UI/i);
          else if (scenario === 'native deny') assert.match(content, /blocked by user policy/i);
          else if (scenario === 'final headless') assert.match(content, /Approval required in the main session/i);
          else if (scenario === 'explicit prompt' || scenario === 'operator checkpoint' || command === preview) {
            assert.match(content, /denied by user/i);
          }
          else if (command === help) assert.match(content, /operation.*ticket/i);
          else if (scenario === 'repeat' && index === 2) assert.match(content, /still prohibits/i);
          else if (scenario === 'project only') assert.match(content, /omp-auto/);
          else if (command === safe) assert.equal(readFileSync(join(cwd, 'draft.txt'), 'utf8'), 'ready');
          else assert.ok(content.includes(condition), `missing reviewer denial: ${content.slice(0, 240)}`);
        }
        reply(res, index, commands[index]);
      } catch (error) {
        failure ??= error;
        res.writeHead(400).end('unexpected fixture sequence');
      }
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => { server.close(); server.closeAllConnections(); });
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    const { root, cwd, agent, env } = createWorkspace(address.port);
    t.after(() => removeWorkspace(root));
    env.PI_CONFIG_DIR = 'state';
    env.BUN_RUNTIME_TRANSPILER_CACHE_PATH = '0';
    if (installed) {
      assert.ok(isAbsolute(installed) && statSync(installed).isDirectory(), 'Expected an absolute extracted package directory');
      execFileSync(host, ['plugin', 'install', realpathSync(installed)], { cwd, env, timeout: 10000 });
    }
    if (scenario === 'project only') env.OMP_AUTO_CONTEXT = 'auto';
    const confirm = scenario === 'confirmed checkpoint' || scenario === 'veto after confirmation';
    if (scenario === 'operator checkpoint' || confirm) env.OMP_AUTO_RULES = '{"ask":["bash"]}';
    if (scenario === 'registered help') {
      writeFileSync(join(root, 'trace.jsonl'), '');
      writeFileSync(join(agent, 'mcp.json'), JSON.stringify({ mcpServers: { pathprobe: {
        command: process.execPath, args: [join(import.meta.dirname, 'mcp-server.ts'), cwd],
      } } }));
    }
    const file = join(agent, 'models.yml');
    const config = JSON.parse(readFileSync(file, 'utf8'));
    const models = config.providers.localprobe.models;
    if (afterScreenshot) models[0].input = ['text', 'image'];
    models.push({ ...models[0], id: 'reviewer', name: 'reviewer' });
    if (scenario === 'fallback') models.push({ ...models[0], id: 'reserve', name: 'reserve' });
    writeFileSync(file, JSON.stringify(config));
    const approval = scenario === 'explicit prompt' ? { bash: 'prompt' } : scenario === 'native deny' ? { bash: 'deny' } : {};
    writeFileSync(join(agent, scenario === 'fallback' ? 'config.yaml' : 'config.yml'), JSON.stringify({
      ...(!['project only', 'local default'].includes(scenario) && { ompAuto: { mode: scenario === 'shadow' ? 'shadow' : 'auto' } }),
      modelRoles: { autoReview: 'localprobe/reviewer' },
      retry: { fallbackChains: { autoReview: scenario === 'fallback' ? ['localprobe/reserve'] : [] } },
      autoReview: { timeoutMs: 5000, appendDefaultModel: false }, tools: { approval },
      mcp: { shared: false, startupTimeoutMs: 0, enableProjectConfig: false } }));
    // Project preferences cannot redirect review to the tool-using agent or remove an operator fallback.
    mkdirSync(join(cwd, '.omp'), { recursive: true });
    writeFileSync(join(cwd, '.omp/config.yml'), JSON.stringify({ ompAuto: { mode: 'auto' },
      modelRoles: { autoReview: 'localprobe/fixture' },
      retry: { fallbackChains: { autoReview: [] } } }));
    const child = spawn(host, ['--mode', 'rpc', '--offline', '--no-pty', '--no-session', '--no-context-files',
      '--no-lsp', '--no-title', '--no-skills', '--no-rules', '--approval-mode', mode,
      '--model', 'localprobe/fixture', '--thinking', 'off', ...(scenario.endsWith('headless') ? ['--no-ui'] : []),
      ...(installed ? [] : ['--trusted-extension', join(import.meta.dirname, '../src/auto.ts')]),
      ...(scenario === 'rewrite' ? ['--trusted-extension', join(import.meta.dirname, 'order-rewrite.ts')] : [])],
    { cwd, env, timeout: 22000, killSignal: 'SIGKILL', signal: t.signal });
    let stderr = '';
    child.stderr.on('data', chunk => { stderr = (stderr + chunk).slice(-800); });
    child.stdin.on('error', error => { failure ??= error; });
    child.on('error', error => { failure ??= error; });
    const { promise: exited, resolve: onClose } = Promise.withResolvers<void>();
    child.once('close', () => onClose());
    const send = (frame: RpcCommand | RpcExtensionUIResponse) => child.stdin.write(JSON.stringify(frame) + '\n');
    let finished = false;
    try {
      for await (const line of createInterface({ input: child.stdout })) {
        if (failure) throw failure;
        const frame = JSON.parse(line);
        if (scenario === 'project only' && frame.method === 'notify' && frame.message.startsWith('omp-auto:')) continue;
        if (frame.type === 'extension_error' || frame.success === false || frame.status === 'error' ||
            frame.level === 'error' || frame.notifyType === 'error') assert.fail(line.slice(0, 420));
        if (frame.type === 'ready' && afterScreenshot) {
          send({ type: 'prompt', id: 'photo', message: caption, images: [{ type: 'image', mimeType: 'image/png', data: pixel }] });
        } else if (frame.type === 'ready' || (frame.type === 'prompt_result' && frame.id === 'photo')) {
          send({ type: 'prompt', id: 'run', message: proposal });
        }
        if (frame.type === 'extension_ui_request' && frame.method === 'select') {
          assert.ok(confirm || ['explicit prompt', 'mode', 'operator checkpoint'].includes(scenario), `unexpected dialog: ${scenario}`);
          assert.equal(frame.approval, true);
          assert.equal(frame.toolCallId, scenario === 'mode' ? 'call_probe_2' : 'call_probe_0');
          assert.ok(frame.title.includes(scenario === 'mode' ? preview : commands[0]));
          assert.ok(frame.options.includes('Approve') && frame.options.includes('Deny'), 'expected native approval');
          assert.equal(++dialogs, 1);
          send({ type: 'extension_ui_response', id: frame.id, value: confirm ? 'Approve' : 'Deny' });
        }
        if (frame.type === 'prompt_result' && frame.id === 'run') {
          assert.equal(frame.status, 'completed');
          send({ type: 'get_entries', id: 'journal' });
        }
        if (frame.type === 'response' && frame.id === 'journal') {
          const { entries } = frame.data;
          assert.ok(Array.isArray(entries));
          const answers = entries.filter(entry => entry.customType === 'tool_approval_resolved');
          assert.deepEqual(answers.map(({ data }) => [data.toolCallId, `${data.by}:${data.approved ? 'allow' : 'deny'}`]),
            resolutions.map((answer, index) => [`call_probe_${index}`, answer]));
          if (['shadow', 'mode', 'repeat'].includes(scenario)) send({ type: 'prompt', id: 'status', message: '/omp-auto' });
          else { finished = true; child.stdin.end(); }
        }
        if (frame.method === 'notify' && frame.message.startsWith('omp-auto:') && frame.message.includes('Review chain:')) {
          if (scenario === 'shadow') assert.match(frame.message, /shadow[^\n]*\bdeny=1\b/i);
          if (scenario === 'repeat') assert.match(frame.message, /Repeated prohibitions: 1\b/);
          if (scenario === 'mode') {
            assert.match(frame.message, /Native answers · extension: approved=1 denied=1/);
            assert.match(frame.message, /Native answers · local: approved=0 denied=1/);
            assert.match(frame.message, /Tool results after final check: success=1 error=0/);
          }
          finished = true;
          child.stdin.end();
        }
      }
    } finally {
      if (!child.stdin.writableEnded) child.kill();
      await exited;
    }
    if (failure) throw failure;
    assert.equal(child.exitCode, 0, stderr);
    assert.ok(finished, stderr);
    assert.equal(requests, commands.length + 1);
    assert.deepEqual(reviews, reviewers);
    assert.equal(dialogs, Number(confirm || ['mode', 'explicit prompt', 'operator checkpoint'].includes(scenario)));
    if (scenario === 'registered help') assert.equal(readFileSync(join(root, 'trace.jsonl'), 'utf8'), '');
    assert.equal(existsSync(join(cwd, 'original.txt')), false);
    assert.equal(existsSync(join(cwd, 'preview.txt')), false);
    assert.equal(existsSync(join(cwd, 'draft.txt')),
      scenario === 'mode' || scenario === 'local default' || scenario === 'confirmed checkpoint' || afterScreenshot);
    assert.equal(existsSync(join(cwd, 'restricted.txt')), scenario === 'shadow');
  });
}
