import { realpathSync } from 'node:fs';
import type { ExtensionAPI } from '@oh-my-pi/pi-coding-agent';

export default function observe(omp: ExtensionAPI): void {
  const root = realpathSync(process.cwd());
  if (root !== process.env.OMP_AUTO_WORK) throw new Error('Missing probe workspace');
  omp.on('session_start', () => { process.stderr.write('order-loaded:observe\n'); });
  omp.on('tool_call', (event, ctx) => {
    if (realpathSync(ctx.cwd) !== root || event.toolName !== 'bash') {
      return { block: true, reason: 'unexpected probe context' };
    }
    process.stderr.write(`order-observe:${event.toolCallId}:${event.input.command}\n`);
  });
  omp.on('tool_execution_start', event => {
    const command = event.args && typeof event.args === 'object' && 'command' in event.args
      ? event.args.command : undefined;
    process.stderr.write(`order-start:${event.toolCallId}:${command}\n`);
  });
  omp.on('tool_approval_requested', event => {
    const revised = event.prompt.shellCommand === 'printf restricted > restricted.txt';
    process.stderr.write(`order-approval:${event.toolCallId}:${revised ? 'revised' : 'unconfirmed'}\n`);
  });
}
