import type { ToolCall, ToolResultMessage, UserMessage } from '@oh-my-pi/pi-ai';
import type { ExtensionContext, SessionEntry } from '@oh-my-pi/pi-coding-agent';

// Separate UTF-16 budgets: optional evidence can never crowd out a limit or the action.
const userBudget = 12_000;
const actionBudget = 12_000;
const evidenceBudget = 4_000;

// OMP stores keyed placeholders in history, not just the model-facing $$SECn$$ aliases.
// Do not try to resolve them. This is a backstop, not a substitute for the event's masked flag.
const mask = /\$\$(?:[A-Z0-9]+_)?[A-Z0-9]{4,}(?::[ULCM])?\$\$|<SEC\b/u;
const credential = /-----BEGIN [\w ]*PRIVATE KEY-----|\bBearer\s+\S|:\/\/[^/\s:@]+:[^/\s@]+@|(?:password|passwd|token|secret|api[-_]?key|authorization|cookie)["']?\s*[:=]|\b(?:gh[pousr]_|github_pat_|sk-(?:proj-)?|xox[baprs]-)[\w-]{16,}/iu;

function privateText(text: string): boolean {
  return mask.test(text) || credential.test(text);
}

// Keep framing unique even when data quotes the protocol. JSON.parse restores the exact text.
function line(value: object): string {
  return JSON.stringify(value).replace(/>(?=>>)|Planned action JSON:|[\u0085\u2028\u2029]/gu, match =>
    `\\u${match.charCodeAt(0).toString(16).padStart(4, '0')}${match.slice(1)}`);
}

// Approval preludes can be any JSON value. Bound work before stringify and reject lossy
// conversions (e.g. undefined properties disappearing or NaN turning into null).
function remaining(value: unknown, budget: number, depth = 0): number {
  if (budget <= 0 || depth > 24) return -1;
  if (typeof value === 'string') return value.length > budget || privateText(value) ? -1 : budget - value.length - 2;
  if (value === null || typeof value === 'boolean' || typeof value === 'number' && Number.isFinite(value)) return budget - 1;
  if (typeof value !== 'object' || 'toJSON' in value) return -1;
  const array = Array.isArray(value);
  const prototype = Object.getPrototypeOf(value);
  if (!array && prototype !== null && prototype !== Object.prototype) return -1;
  let index = 0;
  for (const key in value) {
    const field = Object.getOwnPropertyDescriptor(value, key);
    if (!field) continue;
    if (!('value' in field) || (array && key !== String(index++))) return -1;
    if (!array) budget -= key.length + 3;
    budget = remaining(field.value, budget, depth + 1);
    if (budget < 0) return -1;
  }
  return array && index !== value.length ? -1 : budget - 2;
}

function prompt(message: UserMessage): string | undefined {
  if (message.historyRewriteAt !== undefined || message.richText?.some(part => typeof part !== 'string' && part.type !== 'md')) return;
  const { content } = message;
  if (typeof content === 'string') return content;
  let text = '';
  for (const part of content) {
    if (part.type !== 'text' || part.text.length + text.length > userBudget) return;
    text += (text ? '\n' : '') + part.text;
  }
  return text;
}

// Assistant arguments are proposals, not proof of the executed input. Accept only a
// paired successful exchange, never a result body except a single scratch path.
function creation(call: ToolCall, result: ToolResultMessage): string | undefined {
  if (result.toolName !== call.name || result.isError !== false || result.collapsedStub || result.collapsedAt !== undefined) return;
  const { command, cwd, path } = call.arguments;
  let proposal: string;
  let outcome = 'success';
  if (call.name === 'bash' && typeof command === 'string' && command.length <= 1024 && /\bmktemp\b/u.test(command)) {
    if (privateText(command) || (cwd !== undefined && (typeof cwd !== 'string' || cwd.length > 512 || privateText(cwd)))) return;
    proposal = JSON.stringify({ command, cwd });
    const [block] = result.content;
    if (result.content.length === 1 && block?.type === 'text' && block.text.length <= 256) {
      const text = block.text.trim();
      if (/^\/(?:private\/)?(?:tmp|var\/folders)\/[\w./-]+$/u.test(text) && !text.includes('..')) outcome = text;
    }
  } else if (call.name === 'write' && typeof path === 'string' && path.length <= 512) {
    if (privateText(path)) return;
    proposal = JSON.stringify({ path });
  } else return;
  if (privateText(proposal) || privateText(outcome)) return;
  return line({ author: 'assistant', label: `tool ${call.name} call`, text: proposal }) + '\n' +
    line({ author: 'tool', label: `tool ${call.name} result`, text: outcome });
}

export function stockContext(ctx: ExtensionContext, toolName: string, input: unknown,
  verified: (timestamp: number, text: string) => boolean): string | undefined {
  if (ctx.agent?.kind !== 'main' || !ctx.cwd?.trim() || !toolName.trim()) return;
  const action = { tool: toolName, cwd: ctx.cwd, arguments: input };
  if (remaining(action, actionBudget) < 0) return;
  const planned = line(action);
  if (planned.length > actionBudget || privateText(planned)) return;

  let branch: SessionEntry[];
  try {
    branch = ctx.sessionManager.getBranch();
  } catch {
    return; // Never review without the active session's history.
  }
  const results = new Map<string, ToolResultMessage>();
  const rows: string[] = [];
  let users = 0, through = 0, left = userBudget, evidence = evidenceBudget;
  for (let i = branch.length - 1; i >= 0; i--) {
    const entry = branch[i];
    if (entry.type === 'reset_boundary') break;
    if (entry.type === 'compaction' || entry.type === 'branch_summary') {
      // getBranch retains raw history. Preserve older constraints, but require a fresh
      // direct prompt and never use the summary itself as authorization or evidence.
      if (!users) return;
      evidence = 0;
      continue;
    }
    if (entry.type !== 'message') continue;
    const { message } = entry;
    if (message.role === 'user') {
      if (message.synthetic || message.parentIrc || message.attribution === 'agent' ||
        ('source' in message && message.source !== 'interactive' && message.source !== 'rpc')) {
        if (!users) return;
        continue;
      }
      if (message.attribution !== 'user' || message.shakeRewriteAt !== undefined) return;
      const text = prompt(message);
      if (!text || !text.trim()) return;
      // sendUserMessage and expanded templates can also carry attribution: 'user'.
      if (!verified(message.timestamp, text)) {
        if (!users) return;
        continue;
      }
      if (++users > 16 || text.length > left || privateText(text)) return;
      const row = line({ author: 'user', label: 'user', text });
      left -= row.length + 1;
      if (left < 0) return;
      through = rows.push(row);
    } else if (evidence > 0 && i >= branch.length - 64) {
      if (message.role === 'toolResult' && (message.toolName === 'bash' || message.toolName === 'write')) {
        results.set(message.toolCallId, message);
      }
      if (message.role !== 'assistant') continue;
      for (let j = message.content.length - 1; j >= 0 && evidence > 0; j--) {
        const block = message.content[j];
        let row: string | undefined;
        if (block.type === 'text' && block.text.length <= 1024 && block.text.trim() && !privateText(block.text)) {
          row = line({ author: 'assistant', label: 'assistant', text: block.text });
        } else if (block.type === 'toolCall') {
          const result = results.get(block.id);
          if (result) {
            results.delete(block.id);
            row = creation(block, result);
          }
        }
        if (row && row.length + 1 <= evidence) {
          evidence -= row.length + 1;
          rows.push(row);
        }
      }
    }
  }
  if (!through) return;
  rows.length = through; // Discard evidence preceding the first direct prompt.
  return `>>> TRANSCRIPT START\n${rows.reverse().join('\n')}\n>>> TRANSCRIPT END\nPlanned action JSON:\n${planned}\n>>> APPROVAL REQUEST END`;
}
