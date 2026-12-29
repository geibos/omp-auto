import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createWorkspace, removeWorkspace } from './fixture.ts';

// Explicit release check, never part of offline unit tests. The registry path installs real packages.
const [source, ...rest] = process.argv.slice(2);
assert.ok(source && rest.length === 0, 'Pass an extracted release directory or --registry');
const spec = source === '--registry' ? 'omp-auto' : realpathSync(source);
const manifestDir = source === '--registry' ? join(import.meta.dirname, '..') : spec;
const { version } = JSON.parse(readFileSync(join(manifestDir, 'package.json'), 'utf8'));
assert.match(version, /^\d+\.\d+\.\d+$/);
const { root, cwd, agent, env } = createWorkspace(1);
const host = process.env.OMP_AUTO_TEST_HOST;
const compatible = Boolean(host);
// The host identifies a plugin by its loaded path, not the real path behind a local link.
env.PI_CONFIG_DIR = 'state';
const entry = join(root, 'state/plugins/node_modules/omp-auto/src/auto.ts');
function run(args: string[], input = '') {
  const result = spawnSync(host || 'omp', args, { cwd, input, env: { ...env, OMP_AUTO_CONTEXT: compatible ? 'auto' : 'enforce' },
    encoding: 'utf8', timeout: 30000, killSignal: 'SIGKILL', maxBuffer: 8 * 1024 * 1024 });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr.slice(-500));
  return result.stdout;
}
function rpc(installed: boolean, lang = 'en') {
  env.OMP_AUTO_LANG = lang;
  const args = ['--mode', 'rpc', '--model', 'localprobe/fixture', '--no-pty', '--no-session', '--offline',
    '--no-skills', '--no-rules', '--no-title', '--no-context-files', '--no-lsp',
    ...(compatible ? ['--approval-mode', 'auto-review'] : [])];
  const output = run(args, installed ? '{"type":"prompt","id":"status","message":"/omp-auto"}\n' : '');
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
  if (compatible) {
    const status = run(args, '{"type":"prompt","id":"review","message":"/auto-review status"}\n');
    const report = status.trim().split('\n').map(line => JSON.parse(line)).find(frame => frame.type === 'command_output');
    assert.ok(report?.text.includes(`Review policy: ${entry}\n`));
    assert.match(report.text, installed ? /^Reviewer: localprobe\/fixture$/m : /^Reviewer: unavailable/m);
  }
}
try {
  if (compatible) writeFileSync(join(agent, 'config.yml'), JSON.stringify({
    modelRoles: { autoReview: 'localprobe/fixture' }, autoReview: { extension: entry },
  }));
  rpc(false);
  run(['plugin', 'install', spec]);
  assert.match(run(['plugin', 'list']), new RegExp(`omp-auto@${version.replaceAll('.', '[.]')}(?![\\w.+-])`));
  rpc(true);
  run(['plugin', 'disable', 'omp-auto']);
  rpc(false);
  run(['plugin', 'enable', 'omp-auto']);
  rpc(true, 'ru');
  run(['plugin', 'uninstall', 'omp-auto']);
  assert.doesNotMatch(run(['plugin', 'list']), /\bomp-auto@/);
  assert.equal(existsSync(entry), false);
  rpc(false);
  console.log(`OMP clean profile: absent → installed ${version} → disabled → enabled → uninstalled`);
} finally {
  removeWorkspace(root);
}
