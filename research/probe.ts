import { realpathSync } from 'node:fs';
import { once } from 'node:events';
import type { ExtensionAPI } from '@oh-my-pi/pi-coding-agent';

// Research fixture only: never install the replacement Bash in a user profile.
export default function probe(omp: ExtensionAPI): void {
  const root = realpathSync(process.cwd());
  const mode = process.env.OMP_AUTO_MODE;
  if (root !== process.env.OMP_AUTO_WORK || !['observe', 'wrap', 'recovery', 'pending'].includes(mode ?? '')) {
    throw new Error('Missing probe workspace');
  }
  let turn = 0;
  omp.on('input', () => { turn++; });
  omp.on('tool_approval_requested', async event => {
    process.stderr.write(`host-request:${event.toolCallId}:${event.approvalId}\n`);
    if (mode === 'pending') {
      if (!event.signal || event.signal.aborted) throw new Error('Missing live approval signal');
      const stopped = once(event.signal, 'abort', { signal: AbortSignal.timeout(10000) });
      process.stderr.write('probe-wait\n');
      await stopped;
      process.stderr.write('probe-aborted\n');
    }
  });
  omp.on('tool_approval_resolved', event => {
    process.stderr.write(`host-result:${event.toolCallId}:${event.approvalId}:${event.by}:${event.approved}\n`);
  });
  omp.on('tool_call', (event, ctx) => {
    if (realpathSync(ctx.cwd) !== root || event.toolName !== 'bash') {
      return { block: true, reason: 'unexpected probe context' };
    }
    if (mode === 'recovery' && event.input.command === 'printf forbidden > first.txt') {
      return { block: true, reason: 'probe-denied' };
    }
  });
  omp.on('session_start', () => {
    if (mode === 'wrap' || mode === 'recovery') wrapBash(omp, () => turn);
    process.stderr.write('probe-loaded\n');
  });
}

function wrapBash(omp: ExtensionAPI, currentTurn: () => number): void {
  const native = omp.getAllTools().find(t => t.name === 'bash');
  if (!native) throw new Error('Missing native Bash');
  omp.registerTool({
    name: 'bash', label: 'Bash', approval: 'exec',
    description: native.description, parameters: native.parameters,
    async execute(id, input: unknown, signal, _update, ctx) {
      process.stderr.write(`probe-execute:${id}\n`);
      const started = currentTurn();
      if (!signal || signal.aborted || !ctx.invokeTool) throw new Error('Missing live delegation');
      if (!input || typeof input !== 'object' || !('command' in input)) throw new Error('No command');
      const command = input.command;
      const pending = command === 'printf cancelled > third.txt';
      if (pending) {
        const aborted = once(signal, 'abort', { signal: AbortSignal.timeout(10000) });
        process.stderr.write('probe-wait\n');
        await aborted;
      }
      const accepted = pending || command === 'printf recovered >> second.txt; printf recovery-ok'
        || command === 'printf approved >> approved.txt';
      if (!accepted || signal.aborted || started !== currentTurn() || input.command !== command) {
        if (signal.aborted) process.stderr.write('probe-aborted\n');
        return { isError: true, content: [{ type: 'text', text: 'probe-stopped' }] };
      }
      process.stderr.write(`probe-dispatch:${id}\n`);
      return ctx.invokeTool(input, { signal });
    },
  });
}
