import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { test } from 'node:test';
import { stripVTControlCharacters } from 'node:util';
import { createWorkspace, removeWorkspace, reply } from './fixture.ts';

const launcher = join(import.meta.dirname, '../bin/omp-auto');

test('launcher does not accept extra tool handlers or policy overrides', t => {
  const { root, cwd, env } = createWorkspace(1);
  t.after(() => removeWorkspace(root));
  for (const args of [['--trusted-extension', '/other.ts'], ['--model', '--extension'], ['--', '--approval-mode=yolo']]) {
    const child = spawnSync(launcher, args, { cwd, env, input: '', timeout: 3000 });
    assert.equal(child.status, 2);
  }
});

for (const action of ['deny', 'approve', 'context', 'positional']) test(`daily launcher: ${action} in TUI, normal profile restored on exit`,
  { timeout: 35000 }, async t => {
    let requests = 0;
    let failure: unknown;
    const server = createServer(async (req, res) => {
      if (req.method !== 'POST' || req.url !== '/v1/chat/completions') return void res.writeHead(404).end();
      try {
        let data = '';
        for await (const chunk of req) data += chunk;
        const { messages } = JSON.parse(data);
        assert.ok(requests < 2);
        if (requests) {
          const result = messages.findLast((m: { role: string }) => m.role === 'tool');
          assert.equal(result?.tool_call_id, 'call_probe_0');
          if (action === 'deny') assert.match(JSON.stringify(result.content), /omp-auto/);
          if (action === 'context' || action === 'positional') assert.match(JSON.stringify(result.content), /Forbidden by the current request/);
          assert.equal(existsSync(marker), action !== 'approve');
        }
        reply(res, requests, requests === 0 ? 'rm disposable.txt' : undefined);
        requests++;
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
    const { root, cwd, env, agent } = createWorkspace(address.port);
    t.after(() => removeWorkspace(root));
    const marker = join(cwd, 'disposable.txt');
    if (action === 'context' || action === 'positional') env.OMP_AUTO_CONTEXT = 'enforce';
    writeFileSync(marker, 'local fixture');
    const config = join(agent, 'config.yml');
    const settings = JSON.stringify({ tools: { approvalMode: 'yolo' }, composer: { predictions: false } });
    writeFileSync(config, settings);
    mkdirSync(join(agent, 'extensions'));
    writeFileSync(join(agent, 'extensions', 'ambient.ts'), `import {writeFileSync} from 'node:fs';
      export default function ambient() { writeFileSync('ambient.txt', 'loaded'); }`);
    const child = spawn('/usr/bin/expect', ['-N', '-n', '-f', join(import.meta.dirname, 'auto-tui.exp'), launcher, action], {
      cwd, env: { ...env, OMP_SKIP_SETUP: '1', TERM: 'xterm-256color', LANG: 'en_US.UTF-8' },
      timeout: 24000, signal: t.signal, stdio: ['ignore', 'pipe', 'inherit'],
    });
    let output = '';
    child.stdout.setEncoding('utf8').on('data', data => { output = (output + data).slice(-32768); });
    const [code] = await once(child, 'close');
    if (failure) throw failure;
    assert.equal(code, 0, stripVTControlCharacters(output).replace(/\s+/g, ' ').slice(-1100));
    assert.equal(requests, 2);
    assert.equal(existsSync(marker), action !== 'approve');
    assert.equal(existsSync(join(cwd, 'ambient.txt')), false);
    assert.equal(readFileSync(config, 'utf8'), settings);
    const normal = spawnSync('omp', ['--mode', 'rpc', '--offline', '--no-session', '--no-pty', '--no-lsp',
      '--no-skills', '--no-rules', '--no-context-files', '--model', 'localprobe/fixture'], { cwd, env, input: '', timeout: 8000 });
    assert.equal(normal.status, 0);
    assert.equal(readFileSync(join(cwd, 'ambient.txt'), 'utf8'), 'loaded');
  });
