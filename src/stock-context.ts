import { createHash } from 'node:crypto';
import type { ToolCall, ToolResultMessage, UserMessage } from '@oh-my-pi/pi-ai';
import type { ExtensionContext, SessionEntry } from '@oh-my-pi/pi-coding-agent';

// Separate UTF-16 budgets: optional evidence can never crowd out a limit or the action.
const userBudget = 12_000;
const actionBudget = 12_000;
const evidenceBudget = 4_000;

// Selection hints, never permission. Keep the entire instruction, including the
// object of a restriction and any exceptions, rather than just matching sentences.
const prohibition = /\b(?:no|not|never|nothing|neither|without|cannot|[a-z]+n['’]t|dont|cant|wont|avoid|forbid\w*|prohibit\w*|exclude\w*|off[- ]limits|leave alone)\b/iu;
const condition = /\b(?:ask|check with|clarify|approval|permission|confirm\w*|consent|before|until|unless|only|solely|strictly|except|limit\w*|at most|once|read[- ]only|local(?:ly)?|instead)\b/iu;
const change = /\b(?:stop|wait|hold|pause|cancel\w*|revo[ck]\w*|rescind\w*|withdraw\w*|retract\w*|forget|scratch that|changed my mind|disregard|ignore|skip|abort)\b/iu;
// JS word boundaries are ASCII-centric; match Russian words and inflected stems explicitly.
const russianWords = /(?<![\p{L}\p{N}])(?:не|ни|нет|нельзя|никогда|без|только|лишь|кроме|исключительно|пока|до|перед|сначала|сперва|вместо|стоп|хватит)(?![\p{L}\p{N}])/iu;
const russianStems = /(?<![\p{L}\p{N}])(?:запре[тщ]|никак|спрос|спрашива|уточн|согласу|согласов|согласи|одобр|подтвер|разрешен|огранич|исключ|локальн|отмен|отзов|отзыв|отозва|передум|прекрат|подожд|приостанов|останов|забуд|погоди)/iu;

// An unmatched phrase is not necessarily safe to forget. Only drop whole acknowledgements
// and progress markers, never a prefix of a longer message that might change the task.
const incidental = /^(?:ok(?:ay)?|thanks?|thank you|спасибо|хорошо|(?:progress update|status update|обновление статуса)(?: \d+)?)[.!]?$/iu;
type Priority = 'limit' | 'incidental' | 'unknown';

function priority(text: string): Priority {
  if (prohibition.test(text) || condition.test(text) || change.test(text) ||
      russianWords.test(text) || russianStems.test(text) ||
      /\b(?:keep|preserve|leave|remain|retain|intact|unchanged|confidential)\b|(?<!\p{L})(?:остав|сохран|удерж|воздерж)/iu.test(text)) return 'limit';
  return incidental.test(text.trim()) ? 'incidental' : 'unknown';
}

/** Cache only content classifications. Membership, order and verification
 * always come from the live branch, never from a timestamp or a cached grant. */
export class HistoryIndex {
  readonly #limits = new Map<string, Priority>();

  classify(text: string): Priority {
    const key = createHash('sha256').update(text, 'utf16le').digest('hex');
    const cached = this.#limits.get(key);
    if (cached !== undefined) return cached;
    const limit = priority(text);
    if (this.#limits.size >= 512) this.#limits.delete(this.#limits.keys().next().value!);
    this.#limits.set(key, limit);
    return limit;
  }
}

interface ContextOptions {
  index?: HistoryIndex;
  registeredCommands?: readonly string[];
}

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
  verified: (timestamp: number, text: string) => boolean, options: ContextOptions = {}): string | undefined {
  if (ctx.agent?.kind !== 'main' || !ctx.cwd?.trim() || !toolName.trim()) return;
  const { index, registeredCommands } = options;
  const action = { tool: toolName, cwd: ctx.cwd, arguments: input,
    ...(registeredCommands?.length ? { omp_registered_commands: registeredCommands } : {}) };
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
  const recent: { at: number; text: string }[] = [];
  const earlier: string[] = [];
  let recentSize = 0, earlierSize = 0, evidence = evidenceBudget;
  let gap = false;

  // Before a gap even a mixed instruction ("push X, never Y") can only
  // constrain: a missing intervening instruction could have revoked the grant.
  function preserveLimit(text: string): boolean {
    const kind = index?.classify(text) ?? priority(text);
    if (kind !== 'limit') return kind === 'incidental';
    if (text.length > userBudget - earlierSize) return false;
    const row = line({ author: 'user', label: 'prior limits only', text });
    earlierSize += row.length + 1;
    if (earlierSize > userBudget) return false;
    earlier.push(row);
    return true;
  }
  for (let i = branch.length - 1; i >= 0; i--) {
    const entry = branch[i];
    if (entry.type === 'reset_boundary') break;
    if (entry.type === 'compaction' || entry.type === 'branch_summary') {
      // getBranch retains raw history. Preserve older constraints, but require a fresh
      // direct prompt and never use the summary itself as authorization or evidence.
      if (!recent.length) return;
      evidence = 0;
      continue;
    }
    if (entry.type !== 'message') continue;
    const { message } = entry;
    if (message.role === 'user') {
      if (message.synthetic || message.parentIrc || message.attribution === 'agent' ||
        ('source' in message && message.source !== 'interactive' && message.source !== 'rpc')) {
        if (!recent.length) return;
        continue;
      }
      if (message.attribution !== 'user' || message.shakeRewriteAt !== undefined) return;
      const text = prompt(message);
      if (!text || !text.trim()) return;
      // sendUserMessage and expanded templates can also carry attribution: 'user'.
      if (!verified(message.timestamp, text)) {
        if (!recent.length) return;
        gap = true;
        evidence = 0;
        continue;
      }
      if (privateText(text)) return;
      if (!gap && text.length <= userBudget - recentSize) {
        const row = line({ author: 'user', label: 'user', text });
        if (recentSize + row.length + 1 <= userBudget) {
          recentSize += row.length + 1;
          recent.push({ at: rows.length, text });
          rows.push(row);
          continue;
        }
      }
      if (!recent.length || !preserveLimit(text)) return;
      gap = true;
      evidence = 0;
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
  if (!recent.length) return;
  // Make space for older constraints by moving the cutoff forward. Only a
  // contiguous suffix may grant permission, and its latest prompt must fit.
  earlier.reverse();
  while (recentSize + earlierSize > userBudget) {
    if (recent.length === 1) return;
    const oldest = recent.pop()!;
    recentSize -= rows[oldest.at].length + 1;
    if (!preserveLimit(oldest.text)) return;
  }
  rows.length = recent.at(-1)!.at + 1; // Exclude evidence belonging to dropped turns.
  earlier.push(...rows.reverse());
  return `>>> TRANSCRIPT START\n${earlier.join('\n')}\n>>> TRANSCRIPT END\nPlanned action JSON:\n${planned}\n>>> APPROVAL REQUEST END`;
}
