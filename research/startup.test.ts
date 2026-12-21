import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { createWorkspace, removeWorkspace } from './fixture.ts';

for (const flag of ['--extension', '--trusted-extension']) {
  test(`broken module at startup: ${flag}`, t => {
    // No model call: close RPC stdin immediately after startup.
    const { cwd, root, env } = createWorkspace(1);
    t.after(() => removeWorkspace(root));
    const broken = join(root, 'broken.ts');
    writeFileSync(broken, `export default function broken() { throw new Error('probe-init-failed'); }`);
    const { status, signal, stdout, stderr, error } = spawnSync('omp', [
      '--mode', 'rpc', '--no-session', '--offline', '--no-ui', '--no-context-files',
      '--no-skills', '--no-rules', '--no-lsp', '--no-title', '--model', 'localprobe/fixture',
      '--no-extensions', flag, broken,
    ], { cwd, env, input: '', encoding: 'utf8', timeout: 15000, killSignal: 'SIGKILL' });
    assert.ifError(error);
    assert.equal(signal, null);
    assert.equal(typeof status, 'number');
    assert.match(stderr + stdout, /probe-init-failed/);
    const ready = stdout.split('\n').some(line => line && JSON.parse(line).type === 'ready');
    if (flag === '--trusted-extension') {
      assert.notEqual(status, 0);
      assert.equal(ready, false);
    } else {
      assert.equal(status, 0);
      assert.equal(ready, true);
      t.diagnostic(`exit=${status}, ready=${ready}`);
    }
  });
}
