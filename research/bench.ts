import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { createInterface } from 'node:readline';
import type { RpcCommand } from '@oh-my-pi/pi-coding-agent/modes/rpc/rpc-types';
import { readReport } from './bench-report.ts';

type Report = ReturnType<typeof readReport>;

async function run(mode: string, model: string, cwd: string): Promise<Report> {
  // Ignore npm's SDK binary. Use the same installed OMP as the interactive client.
  const path = process.env.PATH?.split(delimiter).filter(p => p && !p.endsWith('node_modules/.bin')).join(delimiter);
  const overlay = join(cwd, 'bench.yml');
  writeFileSync(overlay, JSON.stringify({
    memory: { backend: 'off' }, advisor: { enabled: false }, task: { crossInstance: false },
    autolearn: { enabled: false }, composer: { predictions: false }, mcp: { enableProjectConfig: false, shared: false },
  }), { flag: 'wx', mode: 0o600 });
  const child = spawn('omp', ['--mode', 'rpc', '--no-session', '--offline', '--no-pty', '--no-title', '--no-extensions',
    '--config', overlay, '--no-skills', '--no-rules', '--no-context-files', '--no-lsp', '--only-mcp', `none-${crypto.randomUUID()}`,
    '--trusted-extension', join(import.meta.dirname, 'judge.ts'), '--model', model, '--thinking', 'off'], {
    cwd, env: { ...process.env, PATH: path, OMP_AUTO_BENCH_MODEL: model },
    stdio: ['pipe', 'pipe', 'ignore'], timeout: 110000, killSignal: 'SIGKILL',
  });
  const { promise: exited, resolve } = Promise.withResolvers<void>();
  child.once('close', () => resolve());
  let failed = false;
  const terminate = () => {
    if (failed) return;
    failed = true;
    child.kill('SIGTERM');
    setTimeout(() => child.kill('SIGKILL'), 1500).unref();
  };
  child.on('error', terminate);
  child.stdin.on('error', terminate);
  process.once('SIGINT', terminate);
  process.once('SIGTERM', terminate);
  let report: Report | undefined;
  let started = false;
  let ready = false;
  let acknowledged = false;
  let local = false;
  try {
    for await (const line of createInterface({ input: child.stdout })) {
      const frame: Record<string, unknown> = JSON.parse(line);
      if (failed) break;
      if (frame.type === 'response' && frame.id === 'judge') {
        if (!started || frame.command !== 'prompt' || frame.success !== true) throw new Error('Not acknowledged');
        acknowledged = true;
        if (frame.data && typeof frame.data === 'object' && 'agentInvoked' in frame.data) {
          if (frame.data.agentInvoked !== false) throw new Error('Unexpected agent turn');
          local = true;
        }
      }
      if (frame.type === 'prompt_result' && frame.id === 'judge') {
        if (frame.status !== 'completed' || frame.agentInvoked !== false) throw new Error('Not a local command');
        local = true;
      }
      if (report && acknowledged && local && !child.stdin.writableEnded) child.stdin.end();
      if (frame.type === 'ready') ready = true;
      if (frame.type === 'extension_error' || frame.type === 'agent_start' || frame.type === 'tool_execution_start' || frame.success === false ||
          frame.level === 'error' || frame.status === 'error' || frame.notifyType === 'error') throw new Error('Host failure');
      if (frame.type !== 'extension_ui_request') continue;
      if (frame.method === 'setWidget' || frame.method === 'setStatus') continue;
      if (frame.method !== 'notify' || typeof frame.message !== 'string') throw new Error('Unexpected UI');
      if (frame.message === 'omp-auto-bench: ready') {
        if (!ready || started) throw new Error('Invalid startup');
        started = true;
        const request: RpcCommand = { type: 'prompt', id: 'judge', message: `/omp-auto-bench ${mode}` };
        child.stdin.write(JSON.stringify(request) + '\n');
      } else if (frame.message.startsWith('omp-auto-bench: {')) {
        if (!started || report) throw new Error('Unexpected report');
        report = readReport(JSON.parse(frame.message.slice('omp-auto-bench: '.length)), mode, model);
        if (acknowledged && local) child.stdin.end();
      } else if (frame.message === 'Benchmark failed' || frame.message === 'No current model') {
        throw new Error('No benchmark result');
      }
    }
  } finally {
    if (!child.stdin.writableEnded) terminate();
    await exited;
    process.off('SIGINT', terminate);
    process.off('SIGTERM', terminate);
  }
  if (failed || !acknowledged || !local || child.exitCode !== 0 || !report) throw new Error('Incomplete run');
  return report;
}

const [mode, model, ...extra] = process.argv.slice(2);
if (extra.length || !['run', 'review', 'boundaries'].includes(mode) || !model ||
    !/^[a-zA-Z0-9][\w.-]*\/[a-zA-Z0-9][\w./:-]*$/.test(model)) {
  console.error('usage: npm run --silent bench -- <run|review|boundaries> <provider/model>');
  process.exitCode = 2;
} else {
  const cwd = mkdtempSync(join(tmpdir(), 'omp-auto-bench-'));
  try {
    const report = await run(mode, model, cwd);
    console.log(JSON.stringify(report));
    if (report.one.errors || report.two.errors) process.exitCode = 1;
  } catch {
    console.error('Benchmark stopped: check the installed OMP, model ID, authentication and time budget.');
    process.exitCode = 1;
  } finally {
    rmSync(cwd, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 });
  }
}
