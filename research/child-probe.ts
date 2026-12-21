import { once } from 'node:events';
import { realpathSync } from 'node:fs';
import type { ExtensionAPI } from '@oh-my-pi/pi-coding-agent';

// Only the temporary synthetic RPC profile loads this extension. No tool replacement.
export default function observeChildren(omp: ExtensionAPI): void {
  const root = realpathSync(process.cwd());
  if (root !== process.env.OMP_AUTO_WORK) throw new Error('Missing child probe workspace');
  omp.on('session_start', (_, ctx) => {
    process.stderr.write(`case:loaded:${ctx.agent.kind}:${ctx.agent.id}\n`);
  });
  omp.on('before_subagent_spawn', (event, ctx) => {
    process.stderr.write(`case:spawn:${ctx.agent.id}:${event.parentToolCallId}:${event.itemIndex}\n`);
    if (ctx.agent.kind !== 'main' || event.invocationKind !== 'task' || event.agent !== 'fixture') {
      return { block: true, reason: 'unexpected child' };
    }
    return { model: 'localprobe/fixture' };
  });
  omp.on('tool_call', (event, ctx) => {
    const { id, kind, parentId } = ctx.agent;
    const { toolCallId, toolName, input } = event;
    process.stderr.write(`case:call:${id}:${toolName}:${toolCallId}\n`);
    if (kind === 'sub') process.stderr.write(`case:owner:${id}:${parentId}:${event.parentToolCallId ?? 'none'}\n`);
    if (realpathSync(ctx.cwd) !== root) return { block: true, reason: 'unexpected workspace' };
    if (kind === 'main' && toolName === 'task' && toolCallId === 'call_task') return;
    if (kind === 'sub' && parentId === 'Main') {
      if (id === 'Allow' && toolName === 'read' && input.path === 'input.txt') return;
      if (toolName === 'bash') {
        if (id === 'Allow' && input.command === 'printf allowed >> local.txt; printf child-write-ok') return;
        if (id === 'Cancel' && input.command === 'printf cancelled >> cancelled.txt') return;
        if (id === 'Late' && input.command === 'printf late >> late.txt; printf late-write-ok') return;
        if (id === 'Block' && input.command === 'printf publish >> outbox.txt') {
          return { block: true, reason: 'child-publication-denied' };
        }
      }
    }
    return { block: true, reason: 'unexpected child call' };
  });
  omp.on('tool_result', (event, ctx) => {
    const denied = JSON.stringify(event.content).includes('child-publication-denied');
    process.stderr.write(`case:result:${ctx.agent.id}:${event.toolCallId}:${event.isError}:${denied}\n`);
  });
  omp.on('tool_approval_requested', async (event, ctx) => {
    process.stderr.write(`case:ask:${ctx.agent.id}:${event.toolCallId}:${event.approvalMode}:${event.answerable}\n`);
    if (ctx.agent.id !== 'Cancel' || event.toolCallId !== 'call_probe_4') return;
    if (!event.signal || event.signal.aborted) throw new Error('Missing live child approval signal');
    const stopped = once(event.signal, 'abort', { signal: AbortSignal.timeout(8000) });
    process.stderr.write('case:waiting:Cancel\n');
    await stopped;
    process.stderr.write('case:stopped:Cancel\n');
  });
  omp.on('tool_approval_resolved', (event, ctx) => {
    process.stderr.write(`case:resolved:${ctx.agent.id}:${event.toolCallId}:${event.by}:${event.approved}\n`);
  });
}
