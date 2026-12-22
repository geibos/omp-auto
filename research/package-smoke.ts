import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { createWorkspace, removeWorkspace } from './fixture.ts';

// Explicit release check, never part of offline unit tests. The registry path installs real packages.
const [source, ...rest] = process.argv.slice(2);
assert.ok(source && rest.length === 0, 'Pass an extracted release directory or --registry');
const spec = source === '--registry' ? 'omp-auto' : realpathSync(source);
const { root, cwd, env } = createWorkspace(1);
function run(args: string[], input = '') {
  const result = spawnSync('omp', args, { cwd, input, env: { ...env, OMP_AUTO_CONTEXT: 'enforce' },
    encoding: 'utf8', timeout: 30000, killSignal: 'SIGKILL', maxBuffer: 8 * 1024 * 1024 });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr.slice(-500));
  return result.stdout;
}
function rpc(installed: boolean) {
  const output = run(['--mode', 'rpc', '--model', 'localprobe/fixture', '--no-pty', '--no-session', '--offline',
    '--no-skills', '--no-rules', '--no-title', '--no-context-files', '--no-lsp'],
    installed ? '{"type":"prompt","id":"status","message":"/omp-auto"}\n' : '');
  const frames = output.trim().split('\n').map(line => JSON.parse(line));
  assert.ok(frames.some(frame => frame.type === 'ready'));
  assert.ok(!frames.some(frame => frame.type === 'extension_error' || frame.type === 'agent_start' || frame.success === false));
  const commands = frames.find(frame => frame.type === 'available_commands_update');
  assert.ok(commands);
  assert.equal(JSON.stringify(commands).includes('"omp-auto"'), installed);
  assert.equal(frames.filter(frame => frame.method === 'notify' && frame.message.startsWith('omp-auto: critical + context')).length,
    Number(installed));
}
try {
  rpc(false);
  run(['plugin', 'install', spec]);
  assert.match(run(['plugin', 'list']), /omp-auto@1\.0\.1\b/);
  rpc(true);
  run(['plugin', 'disable', 'omp-auto']);
  rpc(false);
  run(['plugin', 'enable', 'omp-auto']);
  rpc(true);
  run(['plugin', 'uninstall', 'omp-auto']);
  rpc(false);
  console.log('OMP clean profile: absent → installed 1.0.1 → disabled → enabled → uninstalled');
} finally {
  removeWorkspace(root);
}
