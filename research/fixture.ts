import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import type { ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';

export function reply(res: ServerResponse, index: number, command?: string): void {
  replyTool(res, index, command ? { name: 'bash', input: { command } } : undefined);
}

export function replyTool(res: ServerResponse, index: number, tool?: { name: string; input: object }): void {
  const chunk = (delta: object, finish_reason: string | null = null) => `data: ${JSON.stringify({
    id: `chatcmpl-probe-${index}`, object: 'chat.completion.chunk', model: 'fixture',
    created: Math.floor(Date.now() / 1000), choices: [{ index: 0, delta, finish_reason }],
  })}\n\n`;
  const call = { index: 0, id: `call_probe_${index}`, type: 'function',
    function: { name: tool?.name, arguments: JSON.stringify(tool?.input) } };
  const delta = tool ? { tool_calls: [call] } : { content: 'done' };
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  res.end(chunk({ role: 'assistant', ...delta }) + chunk({}, tool ? 'tool_calls' : 'stop') + 'data: [DONE]\n\n');
}

export function removeWorkspace(root: string): void {
  // OMP can finish writing its temporary native cache just after RPC exit (ENOTEMPTY).
  rmSync(root, { force: true, recursive: true, maxRetries: 4, retryDelay: 100 });
}

export function createWorkspace(port: number): { root: string; cwd: string; agent: string; env: NodeJS.ProcessEnv } {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'omp-auto-')));
  const state = join(root, 'state');
  const agent = join(state, 'agent');
  const cwd = join(root, 'work');
  mkdirSync(agent, { recursive: true });
  mkdirSync(cwd);
  const provider = { baseUrl: `http://127.0.0.1:${port}/v1`, api: 'openai-completions',
    apiKey: 'OMP_AUTO_FIXTURE', models: [{ id: 'fixture', name: 'fixture', reasoning: false,
      input: ['text'], contextWindow: 128000, maxTokens: 2048 }] };
  writeFileSync(join(agent, 'models.yml'), JSON.stringify({ providers: { localprobe: provider } }));
  // npm prepends the SDK's development CLI. Exercise the installed OMP instead.
  const path = process.env.PATH?.split(delimiter)
    .filter(dir => dir && !dir.endsWith('node_modules/.bin')).join(delimiter);
  return { root, cwd, agent, env: { HOME: root, PI_CONFIG_DIR: state, PI_CODING_AGENT_DIR: agent, PATH: path,
    OMP_AUTO_FIXTURE: 'local-only', OMP_AUTO_WORK: cwd, SHELL: '/bin/bash', TMPDIR: root } };
}
