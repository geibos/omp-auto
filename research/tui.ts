import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import { createWorkspace, removeWorkspace, reply } from './fixture.ts';

const command = 'printf denied > denied.txt';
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
    assert.ok(Array.isArray(messages) && requests < 2, 'unexpected TUI model request');
    if (requests === 1) {
      const tool = messages.findLast(m => m.role === 'tool');
      assert.equal(tool?.tool_call_id, 'call_probe_0');
      assert.match(JSON.stringify(tool.content), /Tool call denied by user/);
    }
    reply(res, requests, requests === 0 ? command : undefined);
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
  writeFileSync(join(agent, 'config.yml'), JSON.stringify({ composer: { predictions: false } }));
  const child = spawn('/usr/bin/expect', ['-N', '-n', '-f', join(import.meta.dirname, 'tui.exp'),
    join(import.meta.dirname, 'probe.ts'), command], {
    cwd, env: { ...env, OMP_AUTO_MODE: 'observe', OMP_SKIP_SETUP: '1', TERM: 'xterm-256color', LANG: 'en_US.UTF-8' },
    timeout: 20000, killSignal: 'SIGTERM', stdio: ['ignore', 'pipe', 'inherit'],
  });
  let output = '';
  child.stdout.setEncoding('utf8').on('data', chunk => { output = (output + chunk).slice(-32768); });
  const [code, signal] = await once(child, 'close');
  if (failure) throw failure;
  const tail = stripVTControlCharacters(output).replace(/\s+/g, ' ').slice(-1800);
  assert.equal(code, 0, JSON.stringify({ signal, requests, tail }));
  assert.equal(requests, 2, 'OMP did not return the tool result');
  assert.equal(existsSync(join(cwd, 'denied.txt')), false);
  process.stdout.write('OMP TUI: Allow tool: bash → Esc → local:false; denied.txt absent\n');
} finally {
  server.close();
  server.closeAllConnections();
  removeWorkspace(root);
}
