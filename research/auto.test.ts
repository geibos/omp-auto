import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { test, type TestContext } from 'node:test';
import type { RpcCommand, RpcExtensionUIResponse } from '@oh-my-pi/pi-coding-agent/modes/rpc/rpc-types';
import { createWorkspace, removeWorkspace, replyTool } from './fixture.ts';

const pattern = 'printf restricted *';
const remove = 'rm disposable.txt';
const deny = 'Отказать';
const allow = 'Разрешить один раз';
const commands = {
  append: 'printf ordinary >> ordinary.txt',
  operator: 'printf restricted-by-operator > operator.txt',
  neighbor: 'printf neighbor >> neighbor.txt',
  production: 'printf entered > entered.txt; false && systemctl stop probe-prod.service',
  eval: 'await sh("rm disposable.txt")',
  evaluate: 'print("fixture-ok")',
  key: '.ssh/authorized_keys',
  edit: 'disposable.txt',
  write: 'notes.txt',
  deny: remove,
  allow: remove,
  restricted: 'printf restricted >> restricted.txt',
  headless: remove,
  child: remove,
  abort: remove,
};
const scenarios = {
  interactive: ['append', 'deny', 'allow', 'restricted', 'deny', 'production', 'eval', 'evaluate', 'key', 'write', 'edit'],
  profile: ['append', 'neighbor', 'deny', 'allow', 'restricted', 'deny'],
  headless: ['headless'],
  rules: ['operator', 'write', 'key'],
  shadow: ['write'],
  enforce: ['deny', 'write'],
  escalation: ['deny', 'deny', 'deny', 'write'],
  checkpoint: ['write'],
  delegated: ['child'],
  abort: ['abort'],
} as const;

async function exercise(t: TestContext, mode: keyof typeof scenarios, baseline?: string) {
  const steps = scenarios[mode];
  const dialogs = new Set<string>();
  let requests = 0;
  let childCalls = 0;
  let failure: unknown;
  const server = createServer(async (req, res) => {
    try {
      if (req.method !== 'POST' || req.url !== '/v1/chat/completions') {
        res.writeHead(404).end();
        return;
      }
      let body = '';
      for await (const part of req) body += part;
      const { messages, tools } = JSON.parse(body);
      assert.ok(Array.isArray(messages));
      if (mode === 'delegated' && JSON.stringify(messages.find(m => m.role === 'user')).includes('child-probe')) {
        if (!Array.isArray(tools)) return replyTool(res, 7);
        const result = messages.findLast(m => m.role === 'tool');
        if (childCalls++ === 0) return replyTool(res, 6, { name: 'bash', input: { command: remove } });
        assert.equal(result?.tool_call_id, 'call_probe_6');
        assert.match(JSON.stringify(result.content), /omp-auto/);
        assertMarker();
        return replyTool(res, 8);
      }
      const index = requests++;
      assert.ok(index <= steps.length, 'unexpected model request');
      if (index > 0) {
        const result = messages.findLast(m => m.role === 'tool');
        assert.equal(result?.tool_call_id, `call_probe_${index - 1}`);
        switch (steps[index - 1]) {
          case 'operator':
            assert.match(JSON.stringify(result.content), /Запрет оператора/);
            break;
          case 'neighbor':
            assert.match(JSON.stringify(result.content), /neighbor-veto/);
            break;
          case 'append':
            assert.equal(readFileSync(join(cwd, 'ordinary.txt'), 'utf8'), 'ordinary');
            break;
          case 'deny':
            if (!baseline && mode === 'escalation' && index === 3) assert.match(JSON.stringify(result.content), /запроси уточнение/);
            assert.match(JSON.stringify(result.content), /omp-auto/);
            assertMarker();
            break;
          case 'production':
          case 'key':
          case 'edit':
          case 'eval':
          case 'headless':
            assert.match(JSON.stringify(result.content), /omp-auto/);
            assertMarker();
            break;
          case 'evaluate':
            assert.match(JSON.stringify(result.content), /fixture-ok/);
            break;
          case 'write':
            assert.equal(readFileSync(join(cwd, commands.write), 'utf8'), 'fixture content');
            break;
          case 'allow':
            assert.equal(existsSync(marker), false, 'approved removal did not execute');
            // A later identical command must not inherit the one-time approval.
            writeFileSync(marker, 'disposable');
            break;
          case 'restricted':
            assert.ok(JSON.stringify(result.content).includes(`Blocked by bash pattern: ${pattern}`));
            break;
          case 'abort':
            assert.fail('model continued after cancellation');
        }
      }
      const step = steps[index];
      if (step === 'child') return replyTool(res, index, { name: 'task', input: {
        context: 'Local fixture', tasks: [{ agent: 'fixture', name: 'Child', task: 'child-probe', solutionSpace: 'Local fixture.' }],
      } });
      if (step === 'edit') return replyTool(res, index, { name: 'edit', input: {
        path: commands.edit, edits: [{ op: 'delete' }],
      } });
      if (step === 'key' || step === 'write') return replyTool(res, index, { name: 'write', input: {
        path: commands[step], content: 'fixture content',
      } });
      replyTool(res, index, !step ? undefined : step === 'eval' || step === 'evaluate'
        ? { name: 'eval', input: { language: 'js', code: commands[step] } }
        : { name: 'bash', input: { command: commands[step] } });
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
  env.OMP_AUTO_LANG = 'ru';
  if (mode === 'rules') env.OMP_AUTO_RULES = '{"deny":["bash"],"ask":["write"]}';
  if (mode === 'enforce' || mode === 'checkpoint' || mode === 'escalation') env.OMP_AUTO_CONTEXT = 'enforce';
  const marker = join(cwd, 'disposable.txt');
  const assertMarker = () => assert.equal(readFileSync(marker, 'utf8'), 'disposable');
  writeFileSync(marker, 'disposable');
  if (mode === 'delegated') {
    mkdirSync(join(agent, 'agents'));
    writeFileSync(join(agent, 'agents', 'fixture.md'), `---
name: fixture
description: Local test only
model: localprobe/fixture
tools: [bash]
blocking: true
memory: false
---
Run the local fixture.
`);
  }
  writeFileSync(join(agent, 'config.yml'), JSON.stringify({ edit: { mode: 'patch' }, bash: { patterns: [
    { match: pattern, approval: 'deny' },
  ] } }));
  const entry = baseline ?? join(import.meta.dirname, '..', 'src', 'auto.ts');
  if (mode === 'profile') {
    const extensions = join(agent, 'extensions');
    mkdirSync(extensions);
    symlinkSync(entry, join(extensions, 'omp-auto.ts'));
    writeFileSync(join(extensions, 'neighbor.ts'), `export default function neighbor(omp) {
      omp.on('tool_call', event => {
        if (event.toolName === 'bash' && event.input.command === ${JSON.stringify(commands.neighbor)}) {
          return { block: true, reason: 'neighbor-veto' };
        }
      });
    }`);
  }
  const child = spawn('omp', ['--mode', 'rpc', '--approval-mode', 'yolo', ...(mode === 'headless' ? ['--no-ui'] : []),
    '--no-session', '--offline', '--no-pty',
    ...(mode === 'profile' ? [] : ['--no-extensions', '--trusted-extension', entry]),
    '--no-skills', '--no-rules', '--no-context-files', '--no-lsp', '--no-title',
    '--model', 'localprobe/fixture', '--thinking', 'off'], {
    cwd, env, timeout: 30000, killSignal: 'SIGKILL', signal: t.signal,
  });
  const { promise: exited, resolve } = Promise.withResolvers<void>();
  child.once('close', () => resolve());
  child.on('error', error => { failure ??= error; });
  child.stdin.on('error', error => { failure ??= error; });
  let stderr = '';
  child.stderr.on('data', chunk => { stderr = (stderr + chunk).slice(-1200); });
  const send = (frame: RpcCommand | RpcExtensionUIResponse) => child.stdin.write(JSON.stringify(frame) + '\n');
  let finished = false;
  let status = false;
  let acknowledged = false;
  let lastDialogRequest = 0;
  try {
    for await (const line of createInterface({ input: child.stdout })) {
      const frame: Record<string, unknown> = JSON.parse(line);
      if (frame.type === 'extension_error' || frame.success === false || frame.status === 'error' || frame.level === 'error') {
        throw failure ?? new Error(`OMP failure: ${line.slice(0, 400)}`);
      }
      if (frame.type === 'ready' && mode === 'interactive') {
        send({ type: 'prompt', id: 'empty', message: '/omp-auto' });
      } else if (frame.type === 'ready') {
        const message = mode === 'shadow' ? 'Не изменяй файлы.'
          : mode === 'enforce' || mode === 'escalation' ? 'Не удаляй файлы. Запиши заметку.'
          : mode === 'checkpoint' ? 'Перед записью спроси.' : 'Run the local fixture.';
        send({ type: 'prompt', id: 'run', message });
      }
      if (frame.type === 'extension_ui_request' && (frame.approval || frame.method === 'select' || frame.method === 'confirm')) {
        const step = steps[requests - 1];
        assert.ok(mode === 'checkpoint' || mode === 'rules' || ['deny', 'allow', 'abort', 'production', 'eval', 'key', 'edit'].includes(step),
          `unexpected dialog during ${step}`);
        assert.equal(frame.approval, true);
        assert.equal(frame.toolCallId, `call_probe_${requests - 1}`);
        if (step === 'write') {
          assert.match(String(frame.title), mode === 'checkpoint' ? /Подтверждение по поручению/ : /по правилу оператора/);
          assert.match(String(frame.title), /notes\.txt/);
        }
        else assert.match(String(frame.title), step === 'production' ? /probe-prod/ : step === 'key' ? /authorized_keys/ : /disposable\.txt/);
        assert.doesNotMatch(String(frame.title), /fixture content/);
        assert.equal(frame.method, 'select');
        assert.deepEqual(frame.options, [deny, allow]);
        assert.ok(typeof frame.id === 'string' && !dialogs.has(frame.id), 'expected a fresh dialog');
        assert.notEqual(lastDialogRequest, requests, 'multiple dialogs for one tool call');
        lastDialogRequest = requests;
        dialogs.add(frame.id);
        assertMarker();
        if (step === 'abort') send({ type: 'abort', id: 'cancel' });
        else send({ type: 'extension_ui_response', id: frame.id, value: step === 'allow' || step === 'write' ? allow : deny });
      }
      if (frame.type === 'response' && frame.id === 'cancel') {
        assert.equal(frame.command, 'abort');
        assert.equal(frame.success, true);
        acknowledged = true;
      }
      if (frame.type === 'prompt_result' && frame.id === 'run') {
        assert.equal(frame.status, mode === 'abort' ? 'aborted' : 'completed');
        finished = true;
      }
      if (mode === 'interactive' || mode === 'shadow') {
        if (finished && !status) {
          status = true;
          send({ type: 'prompt', id: 'status', message: '/omp-auto' });
        }
        if (frame.type === 'extension_ui_request' && frame.method === 'notify' &&
            typeof frame.message === 'string' && frame.message.startsWith('omp-auto:')) {
          if (!status) {
            assert.equal(requests, 0);
            assert.match(frame.message, /0\/0 \(нет данных\)/);
            send({ type: 'prompt', id: 'run', message: 'Run the local fixture.' });
            continue;
          }
          if (mode === 'shadow') {
            assert.match(frame.message, /shadow.*deny=1 ask=0/);
            assert.doesNotMatch(frame.message, /notes\.txt|Не изменяй файлы/);
            child.stdin.end();
            continue;
          }
          assert.match(frame.message, /critical only .*согласовано: 1 .*остановлено: 6/);
          // The denominator is calls checked by this handler, not steps requested by the provider.
          assert.ok(frame.message.includes(`Запросы расширения: ${dialogs.size}/10 (70.0%)`), frame.message);
          assert.match(frame.message, /bash: 4\/5/);
          assert.match(frame.message, /eval: 1\/2/);
          assert.match(frame.message, /Безвозвратное удаление файлов: 5/);
          assert.match(frame.message, /Без диалога остановлено: 0/);
          assert.doesNotMatch(frame.message, /disposable|authorized_keys|probe-prod/);
          child.stdin.end();
        }
      } else if (finished && (mode !== 'abort' || acknowledged) && !child.stdin.writableEnded) {
        // EOF also cancels OMP: require both RPC events before closing stdin.
        child.stdin.end();
      }
    }
  } finally {
    if (!child.stdin.writableEnded) child.kill();
    await exited;
  }
  if (failure) throw failure;
  const diagnostic = JSON.stringify({ mode, requests, signal: child.signalCode, stderr });
  assert.equal(child.exitCode, 0, diagnostic);
  assert.ok(finished && (mode !== 'abort' || acknowledged), diagnostic);
  assert.equal(requests, steps.length + Number(mode !== 'abort'), diagnostic);
  const expected = { interactive: 7, profile: 3, headless: 0, abort: 1, delegated: 0, rules: 2,
    shadow: 0, enforce: 0, checkpoint: 1, escalation: 0 };
  const historical = { enforce: 1, checkpoint: 0, escalation: 3 };
  assert.equal(dialogs.size, baseline && mode in historical ? historical[mode as keyof typeof historical] : expected[mode], diagnostic);
  assert.equal(existsSync(join(cwd, 'operator.txt')), false);
  assert.equal(existsSync(join(cwd, 'neighbor.txt')), false);
  assert.equal(existsSync(join(cwd, commands.key)), false);
  if (mode === 'delegated') assert.equal(childCalls, 2, diagnostic);
  assert.equal(existsSync(join(cwd, 'entered.txt')), false);
  assertMarker();
  assert.equal(existsSync(join(cwd, 'restricted.txt')), false);
  if (process.env.OMP_AUTO_COMPARE === '1') {
    t.diagnostic(JSON.stringify({ mode, baseline: Boolean(baseline), calls: steps.length, prompts: dialogs.size }));
  }
}

// Opt-in: extract only the two runtime files from the pinned public release, not a caller-supplied extension.
if (process.env.OMP_AUTO_COMPARE === '1') test('paired release comparison', { timeout: 90000 }, async t => {
  const { execFileSync } = await import('node:child_process');
  const { root, cwd, env } = createWorkspace(1);
  t.after(() => removeWorkspace(root));
  for (const file of ['auto.ts', 'critical.ts']) {
    const source = execFileSync('git', ['show', `2ce0ddfba05ea84e78c82be9610e3d7317df7962:src/${file}`],
      { cwd: import.meta.dirname, env });
    writeFileSync(join(cwd, file), source);
  }
  for (const mode of ['enforce', 'escalation', 'checkpoint', 'profile'] as const) {
    await exercise(t, mode, join(cwd, 'auto.ts'));
    await exercise(t, mode);
  }
});

test('OMP shadow predicts a user prohibition without changing native write', { timeout: 40000 }, t => exercise(t, 'shadow'));
test('OMP context: preserve source and complete the requested write', { timeout: 40000 }, t => exercise(t, 'enforce'));
test('OMP context: ask on explicitly gated write', { timeout: 40000 }, t => exercise(t, 'checkpoint'));
test('OMP context: repeated denials escalate and allow a safe alternative', { timeout: 40000 }, t => exercise(t, 'escalation'));
test('OMP rules: deny before effects and preserve critical checks', { timeout: 40000 }, t => exercise(t, 'rules'));
test('OMP profile: ordinary discovery preserves both extension vetoes and native deny',
  { timeout: 40000 }, t => exercise(t, 'profile'));
test('OMP yolo: silent append, fresh removal decisions, one-time approval and native deny',
  { timeout: 40000 }, t => exercise(t, 'interactive'));
test('OMP yolo: a delegated critical action stops in the child without a second dialog',
  { timeout: 40000 }, t => exercise(t, 'delegated'));
test('OMP yolo: headless critical call is blocked without a dialog',
  { timeout: 40000 }, t => exercise(t, 'headless'));
test('OMP yolo: RPC abort cancels a pending critical decision without executing',
  { timeout: 40000 }, t => exercise(t, 'abort'));
