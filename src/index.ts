import type { ExtensionAPI } from '@oh-my-pi/pi-coding-agent';
import { Observation } from './observation.ts';

export default function observe(omp: ExtensionAPI): void {
  const stats = new Observation();
  const reset = () => stats.reset();
  omp.on('session_start', reset);
  omp.on('session_clear', reset);
  omp.on('session_branch', reset);
  omp.on('session_tree', reset);
  omp.on('session_switch', reset);
  omp.on('session_shutdown', reset);

  omp.on('tool_call', event => {
    stats.call(event.toolName, event.parentToolCallId !== undefined);
  });
  omp.on('tool_approval_requested', event => {
    stats.request(event.approvalId, event.toolName, event.answerable);
  });
  omp.on('tool_approval_resolved', event => {
    stats.resolve(event.approvalId, event.approved, event.by);
  });
  omp.registerCommand('omp-auto', {
    description: 'Session statistics for native approvals (observation only); reset clears counters',
    handler: async (args, ctx) => {
      switch (args.trim()) {
        case '': ctx.ui.notify(stats.summary(), 'info'); break;
        case 'reset': reset(); ctx.ui.notify('omp-auto: reset', 'info'); break;
        default: ctx.ui.notify('Usage: /omp-auto [reset]', 'warning');
      }
    },
  });
}
