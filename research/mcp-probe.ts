import { appendFileSync, realpathSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { ExtensionAPI } from '@oh-my-pi/pi-coding-agent';

export default function probe(omp: ExtensionAPI): void {
  const work = realpathSync(process.cwd());
  if (work !== process.env.OMP_AUTO_WORK) throw new Error('Missing probe workspace');
  const trace = join(dirname(work), 'trace.jsonl');
  function record(event: object) {
    appendFileSync(trace, JSON.stringify(event) + '\n');
  }
  omp.on('session_start', () => { process.stderr.write('mcp-probe-loaded\n'); });
  omp.on('tool_call', (event, ctx) => {
    if (realpathSync(ctx.cwd) !== work || !['bash', 'eval', 'wait', 'mcp__pathprobe_act'].includes(event.toolName)) {
      return { block: true, reason: 'unexpected probe context' };
    }
    record(event);
    if (event.toolName === 'mcp__pathprobe_act') {
      const ticket = event.input.ticket;
      if (typeof ticket === 'string' && ticket.endsWith('_block')) {
        return { block: true, reason: `path-blocked:${ticket}` };
      }
    }
  });
  omp.on('tool_result', ({ type, toolName, toolCallId, parentToolCallId, isError }) => {
    record({ type, toolName, toolCallId, parentToolCallId, isError });
  });
  omp.on('tool_approval_requested', ({ type, toolName, toolCallId, approvalId }) => {
    record({ type, toolName, toolCallId, approvalId });
  });
  omp.on('tool_approval_resolved', ({ type, toolName, toolCallId, approvalId, approved, by }) => {
    record({ type, toolName, toolCallId, approvalId, approved, by });
  });
}
