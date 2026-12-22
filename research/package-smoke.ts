import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { createWorkspace, removeWorkspace } from './fixture.ts';

// Explicit release check, never part of offline unit tests. The registry path installs real packages.
const [source, ...rest] = process.argv.slice(2);
assert.ok(source && rest.length === 0, 'Pass an extracted release directory or --registry');
const spec = source === '--registry' ? 'omp-auto' : realpathSync(source);
const { root, cwd, env } = createWorkspace(1);
const host = process.env.OMP_AUTO_TEST_HOST;
const compatible = Boolean(host);
function run(args: string[], input = '') {
  const result = spawnSync(host || 'omp', args, { cwd, input, env: { ...env, OMP_AUTO_CONTEXT: compatible ? 'auto' : 'enforce' },
    encoding: 'utf8', timeout: 30000, killSignal: 'SIGKILL', maxBuffer: 8 * 1024 * 1024 });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr.slice(-500));
  return result.stdout;
}
function rpc(installed: boolean, lang = 'en') {
  env.OMP_AUTO_LANG = lang;
  const output = run(['--mode', 'rpc', '--model', 'localprobe/fixture', '--no-pty', '--no-session', '--offline',
    '--no-skills', '--no-rules', '--no-title', '--no-context-files', '--no-lsp',
    ...(compatible ? ['--approval-mode', 'auto-review'] : [])],
    installed ? '{"type":"prompt","id":"status","message":"/omp-auto"}\n' : '');
  const frames = output.trim().split('\n').map(line => JSON.parse(line));
  assert.ok(frames.some(frame => frame.type === 'ready'));
  assert.ok(!frames.some(frame => frame.type === 'extension_error' || frame.type === 'agent_start' || frame.success === false));
  const commands = frames.find(frame => frame.type === 'available_commands_update');
  assert.ok(commands);
  assert.equal(JSON.stringify(commands).includes('"omp-auto"'), installed);
  const label = compatible ? 'omp-auto: auto ·' : 'omp-auto: critical + context';
  const reports = frames.filter(frame => frame.method === 'notify' && frame.message.startsWith(label));
  assert.equal(reports.length, Number(installed));
  if (installed) assert.match(reports[0].message, lang === 'ru' ? /Запросы расширения/ : /Extension prompts/);
}
try {
  rpc(false);
  run(['plugin', 'install', spec]);
  assert.match(run(['plugin', 'list']), /omp-auto@2\.0\.0\b/);
  rpc(true);
  run(['plugin', 'disable', 'omp-auto']);
  rpc(false);
  run(['plugin', 'enable', 'omp-auto']);
  rpc(true, 'ru');
  run(['plugin', 'uninstall', 'omp-auto']);
  rpc(false);
  console.log('OMP clean profile: absent → installed 2.0.0 → disabled → enabled → uninstalled');
} finally {
  removeWorkspace(root);
}
