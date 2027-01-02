import { createHash } from 'node:crypto';
import type { ToolCall, ToolResultMessage, UserMessage } from '@oh-my-pi/pi-ai';
import type { ExtensionContext, SessionEntry } from '@oh-my-pi/pi-coding-agent';
import type { Forms } from './forms.ts';

// Separate UTF-16 budgets: optional evidence can never crowd out a limit or the action.
export const defaultLimits = { userChars: 12_000, actionChars: 12_000, evidenceChars: 4_000 };
export const maximumLimits = { userChars: 240_000, actionChars: 80_000, evidenceChars: 40_000 };
export type ReviewLimits = Readonly<typeof defaultLimits>;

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

export function mayRestrictBookkeeping(text: string): boolean {
  return priority(text) === 'limit' || /\b(?:to[- ]?dos?|checklists?|wait|plans?|bookkeeping|instructions?|tools?)\b|туду|чек[- ]?лист|спис[ко]|план|задач|инструмент|жд[аи]|ожида/iu.test(text);
}

/** Cache formatting and classification only. Membership, order and verification
 * always come from the live branch, never from a timestamp or a cached grant. */
export class HistoryIndex {
  readonly #limits = new Map<string, Priority>();
  readonly #rows = new Map<string, string>();
  #size = 0;
  hits = 0;

  clearRows(): void {
    this.#rows.clear();
    this.#size = 0;
  }

  user(text: string, label: 'user' | 'prior limits only'): string {
    const key = label + '\0' + text;
    const cached = this.#rows.get(key);
    if (cached) { this.hits++; return cached; }
    const row = line({author:'user', label, text});
    if (this.#size + row.length > 2 * maximumLimits.userChars) this.clearRows();
    this.#rows.set(key, row);
    this.#size += row.length;
    return row;
  }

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
  limits?: ReviewLimits;
  onOverflow?: () => void;
  index?: HistoryIndex;
  delivered?: (timestamp: number) => boolean;
  restored?: ReadonlySet<number>;
  forms?: Forms;
  childCwd?: string;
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
// Negative means overflow; undefined means the input is not safe to serialize.
function remaining(value: unknown, budget: number, depth = 0): number | undefined {
  if (budget <= 0) return -1;
  if (depth > 24) return;
  if (typeof value === 'string') {
    if (value.length > budget) return -1;
    return privateText(value) ? undefined : budget - value.length - 2;
  }
  if (value === null || typeof value === 'boolean' || typeof value === 'number' && Number.isFinite(value)) return budget - 1;
  if (typeof value !== 'object' || 'toJSON' in value) return;
  const array = Array.isArray(value);
  const prototype = Object.getPrototypeOf(value);
  if (!array && prototype !== null && prototype !== Object.prototype) return;
  let index = 0;
  for (const key in value) {
    const field = Object.getOwnPropertyDescriptor(value, key);
    if (!field) continue;
    if (!('value' in field) || (array && key !== String(index++))) return;
    if (!array) budget -= key.length + 3;
    const left = remaining(field.value, budget, depth + 1);
    if (left === undefined || left < 0) return left;
    budget = left;
  }
  return array && index !== value.length ? undefined : budget - 2;
}

function prompt(message: UserMessage, userBudget: number, overflow: () => undefined): string | undefined {
  if (message.richText?.some(part => typeof part !== 'string' && part.type !== 'md')) return;
  const { content } = message;
  if (typeof content === 'string') return content;
  let text = '';
  for (const part of content) {
    if (part.type !== 'text') return;
    if (part.text.length + text.length > userBudget) return overflow();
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
  const { userChars: userBudget, actionChars: actionBudget, evidenceChars: evidenceBudget } = options.limits ?? defaultLimits;
  function overflow(): undefined { options.onOverflow?.(); }
  if (options.childCwd !== undefined && !options.childCwd.trim()) return;
  const action = { tool: toolName, cwd: options.childCwd ?? ctx.cwd, arguments: input,
    ...(options.childCwd && { delegated: true, parentCwd: ctx.cwd }) };
  const left = remaining(action, actionBudget);
  if (left === undefined) return;
  if (left < 0) return overflow();
  let planned = line(action);
  if (planned.length > actionBudget) return overflow();
  if (privateText(planned)) return;
  if (registeredCommands?.length) {
    const enriched = line({...action, omp_registered_commands: registeredCommands});
    if (enriched.length <= actionBudget && !privateText(enriched)) planned = enriched;
  }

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
  const earlierText: string[] = [];
  let recentSize = 0, earlierSize = 0, earlierChars = 0, evidence = evidenceBudget;
  let gap = false;
  const formIds = new Set<string>();
  let oldestForm = -1;

  // Before a gap even a mixed instruction ("push X, never Y") can only
  // constrain: a missing intervening instruction could have revoked the grant.
  function preserveLimit(text: string): boolean {
    // An unfamiliar instruction may still constrain the task. Retain it verbatim, never as a grant.
    const kind = index?.classify(text) ?? priority(text);
    if (kind === 'incidental') return true;
    // Even the most compact JSON array needs the full text of each non-incidental instruction.
    if (text.length > userBudget - earlierChars) {
      overflow();
      return false;
    }
    earlierChars += text.length;
    earlierText.push(text);
    const row = index?.user(text, 'prior limits only') ?? line({ author: 'user', label: 'prior limits only', text });
    earlierSize += row.length + 1;
    earlier.push(row);
    return true;
  }
  for (let i = branch.length - 1; i >= 0; i--) {
    const entry = branch[i];
    if (entry.type === 'reset_boundary') break;
    if (entry.type === 'compaction' || entry.type === 'branch_summary') {
      // A live delivery must still match its original row. A summary cannot replace it.
      if (!recent.length && (entry.type !== 'compaction' || !options.delivered)) return;
      evidence = 0;
      continue;
    }
    if (entry.type !== 'message') continue;
    const { message } = entry;
    if (message.role === 'toolResult' && message.toolName === 'ask' && options.forms) {
      const submission = options.forms.read(message);
      if (submission === undefined) continue;
      if (!submission || privateText(submission) || formIds.has(message.toolCallId)) {
        if (!recent.length) return;
        gap = true;
        evidence = 0;
        continue;
      }
      formIds.add(message.toolCallId);
      if (options.forms.restored(message.toolCallId)) {
        if (!recent.length) return;
        gap = true;
        evidence = 0;
      }
      if (gap) {
        if (!preserveLimit(submission)) return;
      } else {
        const row = line({ author: 'user', label: 'form submission', text: submission });
        oldestForm = rows.length;
        recentSize += row.length + 1;
        if (recentSize > userBudget) return overflow();
        rows.push(row);
      }
      continue;
    }
    if (message.role === 'user') {
      if (message.synthetic || message.parentIrc || message.attribution === 'agent' ||
        ('source' in message && message.source !== 'interactive' && message.source !== 'rpc')) {
        if (!recent.length) return;
        continue;
      }
      // Older sessions can contain opaque payloads. They were never delivered to this reviewer.
      if (options.delivered && !options.delivered(message.timestamp)) {
        if (!recent.length) return;
        gap = true;
        evidence = 0;
        continue;
      }
      if (message.attribution !== 'user' || message.shakeRewriteAt !== undefined || message.historyRewriteAt !== undefined) return;
      if (options.restored?.has(message.timestamp)) {
        if (!recent.length) return;
        gap = true;
        evidence = 0;
      }
      // A previous screenshot breaks continuity. A verified caption may constrain, never authorize.
      if (typeof message.content !== 'string' && message.content.some(part => part.type === 'image')) {
        if (message.richText?.some(part =>
          typeof part !== 'string' && part.type !== 'image' && part.type !== 'md')) return;
        let caption: string | undefined;
        for (const part of message.content) {
          if (part.type === 'image') continue;
          if (part.type !== 'text' || caption !== undefined) return;
          caption = part.text;
        }
        if (!recent.length) {
          if (!options.delivered || !caption?.trim() || !verified(message.timestamp, caption) || privateText(caption)) return;
          const row = line({ author: 'user', label: 'caption (images omitted)', text: caption });
          recentSize += row.length + 1;
          if (recentSize > userBudget) return overflow();
          recent.push({ at: rows.length, text: caption });
          rows.push(row);
        } else if (caption && verified(message.timestamp, caption) &&
          (privateText(caption) || !preserveLimit(caption))) return;
        gap = true;
        evidence = 0;
        continue;
      }
      const text = prompt(message, userBudget, overflow);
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
        const row = index?.user(text, 'user') ?? line({ author: 'user', label: 'user', text });
        if (recentSize + row.length + 1 <= userBudget) {
          recentSize += row.length + 1;
          recent.push({ at: rows.length, text });
          rows.push(row);
          continue;
        }
      }
      if (!recent.length) return overflow();
      if (!preserveLimit(text)) return;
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
  earlierText.reverse();
  while (recentSize + earlierSize > userBudget) {
    if (recent.length === 1) {
      // Pack chronology, not a model-written summary. Preserve each message boundary and exception.
      const packed = line({ author: 'user', label: 'prior limits only', text: JSON.stringify(earlierText) });
      if (packed.length + 1 + recentSize > userBudget) return overflow();
      earlier.length = 0;
      earlier.push(packed);
      break;
    }
    const oldest = recent.pop()!;
    recentSize -= rows[oldest.at].length + 1;
    if (!preserveLimit(oldest.text)) return;
  }
  if (oldestForm > recent.at(-1)!.at) return overflow();
  rows.length = recent.at(-1)!.at + 1; // Exclude evidence belonging to dropped turns.
  earlier.push(...rows.reverse());
  return `>>> TRANSCRIPT START\n${earlier.join('\n')}\n>>> TRANSCRIPT END\nPlanned action JSON:\n${planned}\n>>> APPROVAL REQUEST END`;
}
