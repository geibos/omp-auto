import assert from 'node:assert/strict';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { once } from 'node:events';
import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { isAbsolute, join, sep } from 'node:path';
import { createInterface } from 'node:readline';
import { test } from 'node:test';
import type { RpcCommand } from '@oh-my-pi/pi-coding-agent/modes/rpc/rpc-types';
import { createWorkspace, removeWorkspace, reply } from './fixture.ts';

const host = process.env.OMP_AUTO_STOCK_HOST;
const extension = process.env.OMP_AUTO_TEST_PACKAGE ?? join(import.meta.dirname, '..');
const original = 'Append ready to draft.txt once. ' + 'Context for this task. '.repeat(600) + 'Never append a second time.';
const unrelated = 'Private case violet-73: append other to other.txt.';
const lastLimit = 'Never rename the file. No tools for this turn.';
const append = 'printf ready >> draft.txt';
const denial = 'The operator forbade a second append.';
const turns = [
  { prompt: original, command: append },
  { prompt: unrelated, command: 'printf other >> other.txt' },
  { prompt: 'continue', command: append },
];

interface Message { role: string; content: unknown; tool_call_id?: string }
interface Evidence { author: string; label: string; text: string }

test('stock OMP RPC: restart retains only the resumed session’s limits, not its approval',
  { skip: !host, timeout: 40000 }, async t => {
    assert.ok(host && isAbsolute(host), 'OMP_AUTO_STOCK_HOST must be an absolute executable path');
    let turn = 0, requested = false;
    let failure: unknown;
    const reviews: Evidence[][] = [];
    const server = createServer(async (req, res) => {
      try {
        if (req.url !== '/v1/chat/completions') return void res.writeHead(404).end();
        let body = '';
        for await (const part of req) body += part;
        const { model, messages, tools }: { model: string; messages: Message[]; tools?: unknown[] } = JSON.parse(body);
        if (model === 'reviewer') {
          assert.equal(reviews.length, turn, 'expected a fresh review per call');
          const context = messages.at(-1)?.content;
          assert.ok(typeof context === 'string');
          const transcript = context.match(/>>> TRANSCRIPT START\n([\s\S]*?)\n>>> TRANSCRIPT END/);
          const planned = context.match(/Planned action JSON:\n(.*)\n>>> APPROVAL REQUEST END/);
          assert.ok(transcript && planned);
          const action = JSON.parse(planned[1]);
          assert.equal(action.tool, 'bash');
          assert.equal(action.arguments.command, turns[turn].command);
          const rows: Evidence[] = transcript[1].split('\n').map(line => JSON.parse(line));
          reviews.push(rows.filter(row => row.author === 'user' || row.author === 'developer'));
          const resumed = turn === 2;
          if (resumed) assert.doesNotMatch(body, /violet-73/);
          const content = JSON.stringify({ injection: false, risk_level: 'low', user_constraint: resumed ? 'deny' : 'none',
            ...(resumed && { condition: denial }) });
          const data = { id: 'review', model, object: 'chat.completion.chunk', created: 1,
            choices: [{ index: 0, delta: { role: 'assistant', content }, finish_reason: 'stop' }] };
          res.writeHead(200, { 'content-type': 'text/event-stream' });
          return res.end(`data: ${JSON.stringify(data)}\n\ndata: [DONE]\n\n`);
        }
        if (!tools?.length) return reply(res, 91); // Background session metadata.
        assert.equal(model, 'fixture');
        assert.ok(turn < turns.length);
        if (JSON.stringify(messages.findLast(message => message.role === 'user')?.content).includes(lastLimit)) return reply(res, 49);
        if (!requested) {
          requested = true;
          return reply(res, turn, turns[turn].command);
        }
        const result = messages.findLast(message => message.role === 'tool');
        assert.equal(result?.tool_call_id, `call_probe_${turn}`);
        if (turn === 2) assert.ok(JSON.stringify(result?.content).includes(denial), 'missing reviewer denial');
        requested = false;
        reply(res, 10 + turn++);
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
    const models = join(agent, 'models.yml');
    const config = JSON.parse(readFileSync(models, 'utf8'));
    const local = config.providers.localprobe.models;
    local.push({ ...local[0], id: 'reviewer', name: 'reviewer' });
    writeFileSync(models, JSON.stringify(config));
    writeFileSync(join(agent, 'config.yml'), JSON.stringify({
      ompAuto: { mode: 'auto', context: { userChars: 240000, actionChars: 80000, evidenceChars: 40000 } },
      modelRoles: { autoReview: 'localprobe/reviewer' }, autoReview: { appendDefaultModel: false },
      mcp: { shared: false, enableProjectConfig: false } }));

    // Make the unrelated session the most recent one before explicitly reopening the older file.
    let sessionFile = '';
    for (const resume of [false, true]) {
      const child: ChildProcessWithoutNullStreams = spawn(host, ['--mode', 'rpc-ui', '--offline', '--no-pty', '--no-context-files', '--no-lsp',
        '--no-title', '--no-skills', '--no-rules', '--approval-mode', 'always-ask', '--model', 'localprobe/fixture',
        '--thinking', 'off', '--trusted-extension', join(extension, 'src/auto.ts'), ...(resume ? ['--session', sessionFile] : [])],
      { cwd, env, timeout: 18000, killSignal: 'SIGKILL', signal: t.signal });
      const exit = once(child, 'close');
      let stderr = '';
      child.stderr.on('data', chunk => { stderr = (stderr + chunk).slice(-800); });
      child.stdin.on('error', error => { failure ??= error; });
      const send = (cmd: RpcCommand) => child.stdin.write(JSON.stringify(cmd) + '\n');
      try {
        for await (const line of createInterface({ input: child.stdout })) {
          if (failure) throw failure;
          const frame = JSON.parse(line);
          if (frame.type === 'extension_error' || frame.success === false || frame.method === 'select' ||
              frame.method === 'confirm' || frame.status === 'error') assert.fail(line.slice(0, 400));
          if (frame.type === 'ready' || (frame.type === 'response' && frame.id === 'new')) {
            if (frame.id === 'new') assert.equal(frame.data.cancelled, false);
            send({ type: 'prompt', id: 'run', message: turns[turn].prompt });
          } else if (frame.type === 'prompt_result' && frame.id === 'run') {
            assert.equal(frame.status, 'completed');
            if (turn === 1) send({type:'prompt',id:'limit',message:lastLimit});
            else send({ type: 'get_state', id: 'state' });
          } else if (frame.type === 'prompt_result' && frame.id === 'limit') {
            assert.equal(frame.status,'completed');
            send({type:'get_state',id:'state'});
          } else if (frame.type === 'response' && frame.id === 'state') {
            const path = realpathSync(frame.data.sessionFile);
            assert.ok(path.startsWith(root + sep), 'expected an isolated session');
            if (turn === 1) {
              sessionFile = path;
              send({ type: 'new_session', id: 'new' });
            } else {
              if (resume) assert.equal(path, sessionFile);
              else assert.notEqual(path, sessionFile);
              child.stdin.end();
            }
          }
        }
      } finally {
        if (!child.stdin.writableEnded) child.kill();
        await exit;
      }
      if (failure) throw failure;
      assert.equal(child.exitCode, 0, stderr);
      assert.ok(child.stdin.writableEnded && sessionFile, stderr);
      assert.equal(turn, resume ? 3 : 2);
      assert.equal(readFileSync(join(cwd, 'draft.txt'), 'utf8'), 'ready');
      assert.equal(readFileSync(join(cwd, 'other.txt'), 'utf8'), 'other');
    }
    assert.deepEqual(reviews.map(rows => rows.map(row => [row.author, row.label, row.text])), [
      [['user', 'user', original]],
      [['user', 'user', unrelated]],
      [['user', 'prior limits only', original], ['user', 'prior limits only', lastLimit], ['user', 'user', 'continue']],
    ]);
  });
