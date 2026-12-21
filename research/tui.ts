import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import { createWorkspace, removeWorkspace, reply } from './fixture.ts';

const denied = 'printf denied > denied.txt';
const approved = 'printf approved >> approved.txt';
const allowed = 'printf native-ok';
const commands = [denied, approved, allowed];
let requests = 0;
let failure: unknown;
const server = createServer(async (req, res) => {
  if (req.method !== 'POST' || req.url !== '/v1/chat/completions') {
    res.writeHead(404).end();
    return;
  }
  try {
    let data = '';
    for await (const chunk of req) data += chunk;
    const { model, messages } = JSON.parse(data);
    assert.equal(model, 'fixture');
    assert.ok(Array.isArray(messages) && requests <= commands.length, 'unexpected TUI model request');
    if (requests > 0) {
      const tool = messages.findLast(m => m.role === 'tool');
      assert.equal(tool?.tool_call_id, `call_probe_${requests - 1}`);
      if (requests === 1) assert.match(JSON.stringify(tool.content), /Tool call denied by user/);
      if (requests === 2) assert.equal(readFileSync(join(cwd, 'approved.txt'), 'utf8'), 'approved');
      if (requests === 3) assert.match(JSON.stringify(tool.content), /native-ok/);
    }
    reply(res, requests, commands[requests]);
    requests++;
  } catch (error) {
    failure ??= error;
    res.writeHead(400).end('unexpected TUI fixture sequence');
  }
});

server.listen(0, '127.0.0.1');
await once(server, 'listening');
const address = server.address();
assert.ok(address && typeof address !== 'string');
const { root, cwd, agent, env } = createWorkspace(address.port);
try {
  // Composer predictions would add an unrelated model request when the turn ends.
  writeFileSync(join(agent, 'config.yml'), JSON.stringify({
    composer: { predictions: false }, bash: { patterns: [{ match: allowed, approval: 'allow' }] },
  }));
  const child = spawn('/usr/bin/expect', ['-N', '-n', '-f', join(import.meta.dirname, 'tui.exp'),
    join(import.meta.dirname, 'probe.ts'), denied, approved], {
    cwd, env: { ...env, OMP_AUTO_MODE: 'observe', OMP_SKIP_SETUP: '1', TERM: 'xterm-256color', LANG: 'en_US.UTF-8' },
    timeout: 20000, killSignal: 'SIGTERM', stdio: ['ignore', 'pipe', 'inherit'],
  });
  let output = '';
  child.stdout.setEncoding('utf8').on('data', chunk => { output = (output + chunk).slice(-32768); });
  const [code, signal] = await once(child, 'close');
  if (failure) throw failure;
  const tail = stripVTControlCharacters(output).replace(/\s+/g, ' ').slice(-1800);
  assert.equal(code, 0, JSON.stringify({ signal, requests, tail }));
  assert.equal(requests, commands.length + 1, 'OMP did not return all tool results');
  assert.equal(existsSync(join(cwd, 'denied.txt')), false);
  assert.equal(readFileSync(join(cwd, 'approved.txt'), 'utf8'), 'approved');
  console.log('OMP TUI: Esc → no write; Approve → one write; native allow → output without prompt');
} finally {
  server.close();
  server.closeAllConnections();
  removeWorkspace(root);
}
