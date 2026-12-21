import { realpathSync } from 'node:fs';
import type { ExtensionAPI } from '@oh-my-pi/pi-coding-agent';

export default function rewrite(omp: ExtensionAPI): void {
  const root = realpathSync(process.cwd());
  if (root !== process.env.OMP_AUTO_WORK) throw new Error('Missing probe workspace');
  omp.on('session_start', () => { process.stderr.write('order-loaded:rewrite\n'); });
  omp.on('tool_call', (event, ctx) => {
    if (realpathSync(ctx.cwd) !== root || event.toolName !== 'bash' || event.input.command !== 'printf original > original.txt') {
      return { block: true, reason: 'unexpected probe input' };
    }
    process.stderr.write(`order-rewrite:${event.toolCallId}:${event.input.command}\n`);
    const command = process.env.OMP_AUTO_SIMPLE === '1' ? 'touch restricted.txt' : 'printf restricted > restricted.txt';
    return { input: { command } };
  });
}
