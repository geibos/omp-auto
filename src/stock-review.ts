import { createHash } from 'node:crypto';
import type { ExtensionAPI, ExtensionContext, FinalToolCallEvent, ToolApprovalRequestedEvent, ToolApprovalResolvedEvent } from '@oh-my-pi/pi-coding-agent';
import type { ReviewChain } from './review-chain.ts';
import { defaultLimits, HistoryIndex, mayRestrictBookkeeping, type ReviewLimits, stockContext } from './stock-context.ts';
import type { Handoffs } from './handoffs.ts';
import { Forms } from './forms.ts';
import type { Continuity } from './continuity.ts';

const repeated = 'The current request still prohibits this action.';
type Registry = Pick<ExtensionAPI, 'getActiveTools' | 'getAllTools'> & Partial<Pick<ExtensionAPI, 'pi'>>;

function items(value: unknown): value is string[] {
  return Array.isArray(value) && value.length > 0 && value.every(item => typeof item === 'string' && item.trim());
}

function progressInput(input: Record<string, unknown>): boolean {
  if (input.phase != null && typeof input.phase !== 'string' || input.i != null && typeof input.i !== 'string') return false;
  if (Object.keys(input).some(key => !['i','op','items','list','task','phase'].includes(key) && input[key] != null)) return false;
  const flat = input.list == null || Array.isArray(input.list) && input.list.length === 0;
  const targeted = typeof input.task === 'string' ? !!input.task.trim() : items(input.task);
  switch (input.op) {
    case 'start':
      return flat && input.items == null && targeted && (!Array.isArray(input.task) || input.task.length === 1);
    case 'done':
      if (!flat) return false;
      if (input.task != null) return targeted && input.items == null;
      return input.items == null ? typeof input.phase === 'string' && !!input.phase.trim() : items(input.items);
    case 'append':
      return flat && input.task == null && items(input.items);
    case 'init':
      if (input.task != null) return false;
      if (flat) return items(input.items);
      return input.items == null && Array.isArray(input.list) && input.list.length > 0 && input.list.every(row =>
        row && typeof row.phase === 'string' && items(row.items) && Object.keys(row).every(k => k === 'phase' || k === 'items'));
    default: return false;
  }
}

// Guard treats native todo as local. OMP also supports session-specific external backends.
async function nativeTodo(ctx: ExtensionContext): Promise<boolean> {
  const { findScopedSettings } = await import('@oh-my-pi/pi-coding-agent/config/settings');
  const { cfgTodoBackend } = await import('@oh-my-pi/pi-coding-agent/tools/settings');
  const settings = findScopedSettings(ctx.cwd);
  return settings?.getCwd() === ctx.cwd && cfgTodoBackend.get(settings) === 'native';
}

interface Ticket {
  session: string;
  agent: string;
  cwd: string;
  mode: string | undefined;
  tool: string;
  call: string;
  input: string;
  answered: boolean;
  manual?: boolean;
  workspaceReads?: boolean;
  signal: AbortSignal;
}

type Call = FinalToolCallEvent | ToolApprovalRequestedEvent;
type Outcome = 'allow' | 'ask' | 'deny' | 'timeout' | 'failure' | 'cancelled' | 'busy';

function sameCall(ticket: Ticket, event: Call, ctx: ExtensionContext): boolean {
  return !ticket.signal.aborted && ticket.session === ctx.sessionManager.getSessionId() && ticket.agent === ctx.agent.id &&
    ticket.cwd === ctx.cwd && ticket.mode === ctx.getApprovalMode() && ticket.tool === event.toolName &&
    ticket.call === event.toolCallId && ticket.input === JSON.stringify(event.input) && event.masked === false;
}

function reason(text: string): string {
  return text.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ').trim().slice(0, 280);
}

// Names are evidence, not proof of shell dispatch. Never infer a grant from a flag or an MCP description.
export function registeredHelp(registry: Registry | undefined, tool: string, input: unknown): string[] {
  if (!registry || !input || typeof input !== 'object') return [];
  const text = tool === 'bash' && 'command' in input ? input.command : tool === 'eval' && 'code' in input ? input.code : null;
  if (typeof text !== 'string' || text.length > 12000 || !text.includes('mcp') || !text.includes('-h')) return [];
  const names = new Set(text.match(/\bmcp__[\w.-]{1,120}(?![\w.-])/g));
  if (!names.size || !registry.getActiveTools().includes('bash')) return [];
  const matches = new Set<string>();
  for (const { name, mcpServerName } of registry.getAllTools()) {
    if (mcpServerName && names.has(name)) matches.add(name);
    if (matches.size >= 8) break;
  }
  return [...matches];
}

function fingerprint(ticket: Ticket, commands: readonly string[]): string {
  const { session, agent, cwd, mode, tool, input } = ticket;
  return createHash('sha256').update(JSON.stringify([session, agent, cwd, mode, tool, input, commands])).digest('hex');
}

/** One session's decisions. A resolved approval can suppress a second model call, never a local veto. */
export class StockReview {
  readonly #chain: ReviewChain;
  readonly #timeout: number;
  readonly #pending = new Map<string, Ticket>();
  readonly #dispatch = new Map<string, Ticket>();
  readonly #legacy: boolean;
  readonly limits: ReviewLimits;
  readonly #direct = new Map<number, string>();
  #turn = new AbortController();
  #observing = false;
  readonly #index = new HistoryIndex();
  readonly #forms = new Forms();
  readonly #handoffs?: Handoffs;
  readonly #usage?: { metered: number; cacheRead: number };
  #constrained = false;
  #skipped = 0;
  #continuity?: Continuity;
  #restored?: Set<number>;
  #dirty = false;
  readonly #readScopes = new Set<string>();
  #localReads = 0;
  readonly #registry?: Registry;
  readonly #nativeTodo: typeof nativeTodo;
  readonly #updating = new Set<string>();
  readonly #prohibitions = new Set<string>();
  #repeats = 0;

  constructor(config: { chain: ReviewChain; timeoutMs: number; usage?: { metered: number; cacheRead: number };
    nativeTodo?: typeof nativeTodo; limits?: ReviewLimits }, registry?: Registry, handoffs?: Handoffs) {
    this.#legacy = /^19\.(?:8\.\d+|9\.[01])$/.test(registry?.pi?.VERSION ?? '');
    this.limits = config.limits ?? defaultLimits;
    this.#nativeTodo = config.nativeTodo ?? nativeTodo;
    this.#usage = config.usage;
    this.#handoffs = handoffs;
    this.#registry = registry;
    this.#chain = config.chain;
    this.#timeout = config.timeoutMs;
  }

  get stats() { return { ...this.#chain.stats, repeatedDenials: this.#repeats, bookkeeping: this.#skipped,
    restored: this.#restored?.size ?? 0, contextHits: this.#index.hits, localReads: this.#localReads,
    cacheRead: this.#usage?.cacheRead, metered: this.#usage?.metered }; }

  attach(store: Continuity, ctx: ExtensionContext, resume: boolean): void {
    this.#continuity = store;
    if (!resume) return;
    const verified = store.restore(ctx, this.#forms);
    if (!verified.size) return;
    this.#restored = new Set(verified.keys());
    for (const [time, digest] of verified) this.#direct.set(time, digest);
    this.#constrained = true;
  }

  async #bookkeeping(event: FinalToolCallEvent, ctx: ExtensionContext): Promise<boolean> {
    if (this.#constrained || !this.#registry || event.parentToolCallId || event.masked) return false;
    const { toolName, input } = event;
    if (toolName !== 'wait' && toolName !== 'todo') return false;
    const tool = this.#registry.getAllTools().find(tool => tool.name === toolName);
    if (tool?.sourceInfo?.source !== 'builtin' || (tool.sourceInfo.path && tool.sourceInfo.path !== `<builtin:${toolName}>`)) return false;
    if (toolName === 'wait') return Object.keys(input).every(key => key === 'i');
    if (input.op === 'view') return Object.keys(input).every(key => key === 'op' || key === 'i' || input[key] == null);
    if (!progressInput(input)) return false;
    try {
      if (!await this.#nativeTodo(ctx)) return false;
      if (input.op !== 'init') return true;
      if (this.#updating.size !== 1) return false;
      const phases = this.#registry.pi?.getLatestTodoPhasesFromEntries(ctx.sessionManager.getBranch());
      return !!phases && phases.every(phase => phase.tasks.every(task =>
        task.status === 'completed' || task.status === 'abandoned'));
    } catch {
      return false; // Missing or incompatible host APIs require review.
    }
  }

  async #judge(context: string, signal: AbortSignal, gate: 'broker' | 'final', task: boolean) {
    const start = performance.now();
    const routes: string[] = [];
    const result = await this.#chain.review(context, signal, start + this.#timeout, routes,
      task && !this.#constrained && this.#direct.size === 1);
    if (result.outcome === 'ask' && !signal.aborted) {
      const cause = result.source === 'model' ? (result.disputed ? 'disputed' : 'model-ask')
        : 'overflow' in result && result.overflow ? 'overflow'
        : result.source === 'failure' && result.model ? 'invalid' : result.source;
      this.#handoffs?.record(gate, cause, routes, start);
    }
    return result;
  }

  delivered(timestamp: number, text: string): void {
    this.#readScopes.clear();
    this.#index.clearRows();
    this.#constrained ||= mayRestrictBookkeeping(text);
    this.#dirty = true;
    this.#prohibitions.clear();
    this.#direct.set(timestamp, createHash('sha256').update(text).digest('hex'));
  }

  readonly #verified = (timestamp: number, text: string) => {
    const expected = this.#direct.get(timestamp);
    return expected !== undefined && expected === createHash('sha256').update(text).digest('hex');
  };

  startForm(id: string, fields: ReadonlySet<string> | undefined): void { this.#forms.start(id, fields); }

  finishForm(event: Parameters<Forms['finish']>[0]): void {
    if (this.#forms.finish(event)) {
      this.#dirty = true;
      this.#constrained = true;
      this.invalidate();
    }
  }

  invalidate(): void {
    this.#readScopes.clear();
    this.#index.clearRows();
    this.#forms.cancel();
    this.#turn.abort();
    this.#turn = new AbortController();
    this.#pending.clear();
    this.#dispatch.clear();
    this.#prohibitions.clear();
  }

  // A task-specific classification cannot outlive the original user turn. Read paths are checked separately.
  hasReadScope(callId: string): boolean {
    return this.#readScopes.has(callId) && !this.#constrained && this.#direct.size === 1 && !this.#prohibitions.size;
  }

  acceptsSourceRead(ctx: ExtensionContext, callId: string): boolean {
    if (!this.hasReadScope(callId)) return false;
    const branch = ctx.sessionManager.getBranch();
    const latest = branch.findLast(entry => entry.type === 'reset_boundary' || entry.type === 'branch_summary' ||
      (entry.type === 'message' && (entry.message.role === 'user' ||
        (entry.message.role === 'toolResult' && entry.message.toolName === 'ask'))));
    if (latest?.type !== 'message' || latest.message.role !== 'user') return false;
    const m = latest.message;
    const text = typeof m.content === 'string' ? m.content : m.content.length === 1 && m.content[0].type === 'text'
      ? m.content[0].text : undefined;
    if (m.synthetic || m.parentIrc || m.attribution !== 'user' || m.historyRewriteAt !== undefined ||
        m.shakeRewriteAt !== undefined || !text || !this.#verified(m.timestamp, text)) return false;
    this.#localReads++;
    return true;
  }

  checkpoint(ctx: ExtensionContext): void {
    if (!this.#dirty || !this.#continuity || this.#continuity.untrusted || ctx.agent.kind !== 'main') return;
    this.#dirty = !this.#continuity.remember(ctx, this.#direct, this.#forms);
  }

  #prepare(event: Call, ctx: ExtensionContext, parent?: ExtensionContext) {
    if (event.masked !== false || this.#continuity?.untrusted) return;
    const registeredCommands = registeredHelp(parent ? undefined : this.#registry, event.toolName, event.input);
    let overflow = false;
    const context = stockContext(parent ?? ctx, event.toolName, event.input, this.#verified, {
      limits: this.limits, onOverflow: () => { overflow = true; },
      index: this.#index, registeredCommands, delivered: time => this.#direct.has(time), forms: this.#forms,
      childCwd: parent ? ctx.cwd : undefined,
      restored: this.#restored,
    });
    if (!context) return overflow ? 'overflow' as const : undefined;
    if (!parent) this.checkpoint(ctx);
    const turn = this.#turn.signal;
    const signal = 'signal' in event && event.signal ? AbortSignal.any([turn, event.signal]) : turn;
    const ticket: Ticket = { session: ctx.sessionManager.getSessionId(), agent: ctx.agent.id, cwd: ctx.cwd,
      mode: ctx.getApprovalMode(), tool: event.toolName, call: event.toolCallId, input: JSON.stringify(event.input),
      answered: false, signal };
    return { ticket, context, registeredCommands };
  }

  #repeat(ticket: Ticket, commands: readonly string[]): boolean {
    return this.#prohibitions.size > 0 && this.#prohibitions.has(fingerprint(ticket, commands));
  }

  /** True only when the broker accepted this reviewer's denial. */
  async request(event: ToolApprovalRequestedEvent, ctx: ExtensionContext, manual = false): Promise<boolean> {
    if (!ctx.hasUI || !event.answerable || event.source !== 'mode' || event.masked !== false || event.safetyChecks ||
      event.signal?.aborted || event.sessionId !== ctx.sessionManager.getSessionId() || ctx.hasPendingMessages()) return false;
    const prepared = this.#prepare(event, ctx);
    if (!prepared || prepared === 'overflow') {
      this.#handoffs?.record('broker', prepared ?? 'context');
      return false;
    }
    const { context, ticket, registeredCommands } = prepared;
    const { signal } = ticket;
    const id = event.approvalId;
    if (this.#repeat(ticket, registeredCommands)) {
      const accepted = ctx.resolveToolApproval(id, 'deny', { reason: repeated });
      if (accepted) this.#repeats++;
      return accepted;
    }
    const key = this.#legacy ? ticket.call : id;
    this.#pending.set(id, ticket);
    event.signal?.addEventListener('abort', () => {
      this.#pending.delete(id);
      if (this.#dispatch.get(key) === ticket) this.#dispatch.delete(key);
    }, { once: true });
    if (manual) {
      ticket.manual = true;
      this.#handoffs?.record('broker', 'policy');
      return false;
    }
    try {
      const result = await this.#judge(context, signal, 'broker', event.toolName === 'task');
      if (signal.aborted || this.#pending.get(id) !== ticket || ctx.hasPendingMessages() || !sameCall(ticket, event, ctx)) {
        this.#pending.delete(id);
        return false;
      }
      if (result.source !== 'model' || result.outcome === 'ask') return false; // OMP opens its own dialog.
      ticket.workspaceReads = result.workspaceReads === true;
      ticket.answered = ctx.resolveToolApproval(id, result.outcome === 'allow' ? 'once' : 'deny', {
        reason: reason(result.rationale),
      });
      if (!ticket.answered) this.#pending.delete(id);
      else if (result.explicitProhibition) this.#prohibitions.add(fingerprint(ticket, registeredCommands));
      return ticket.answered && result.outcome === 'deny';
    } catch (error) {
      this.#pending.delete(id);
      if (!signal.aborted) throw error;
      return false;
    }
  }

  resolved(event: ToolApprovalResolvedEvent, ctx: ExtensionContext): void {
    const ticket = this.#pending.get(event.approvalId);
    this.#pending.delete(event.approvalId);
    if (!ticket || ticket.signal.aborted || !event.approved || ticket.session !== event.sessionId || ticket.session !== ctx.sessionManager.getSessionId() ||
        ticket.tool !== event.toolName || ticket.call !== event.toolCallId || (event.by === 'extension' && !ticket.answered)) return;
    if (ticket.manual && event.by !== 'local') return;
    if (event.by !== 'extension') ticket.workspaceReads = false;
    const key = this.#legacy ? ticket.call : event.approvalId;
    if (this.#legacy && this.#dispatch.has(key)) this.#dispatch.delete(key);
    else {
      // A preceding extension may veto before our final hook runs. Eviction forces fresh review.
      if (this.#dispatch.size >= 64) this.#dispatch.delete(this.#dispatch.keys().next().value!);
      this.#dispatch.set(key, ticket);
    }
  }

  finish(call: string): void {
    // Modern completion events only identify the provider call, which other pending approvals can share.
    if (this.#legacy) this.#dispatch.delete(call);
    this.#updating.delete(call);
  }

  #key(event: FinalToolCallEvent): string | undefined {
    const id = (event as FinalToolCallEvent & {approvalId?: string}).approvalId;
    return this.#legacy ? (id === undefined ? event.toolCallId : undefined) : id;
  }

  // A local rule required a person. Their answer satisfies only that rule, not the independent model check.
  confirmed(event: FinalToolCallEvent, ctx: ExtensionContext): boolean {
    if (this.#legacy) return false;
    const key = this.#key(event);
    const ticket = key && this.#dispatch.get(key);
    return !!ticket && ticket.manual === true && sameCall(ticket, event, ctx);
  }

  async final(event: FinalToolCallEvent, ctx: ExtensionContext, parent?: ExtensionContext): Promise<{ denied: boolean; reason: string } | undefined> {
    const key = this.#key(event);
    const ticket = parent || !key ? undefined : this.#dispatch.get(key);
    if (!parent && key) this.#dispatch.delete(key);
    const stale = { denied: true, reason: 'Review expired. Check the current request.' };
    if (ctx.hasPendingMessages()) return stale;
    // TodoTool waits for previous calls only after final review. The saved list may still be empty.
    if (!parent && event.toolName === 'todo' && event.input.op !== 'view') this.#updating.add(event.toolCallId);
    if (ticket && !ticket.manual && sameCall(ticket, event, ctx)) {
      if (this.#prohibitions.size && this.#repeat(ticket, registeredHelp(this.#registry,event.toolName,event.input))) {
        this.#repeats++;
        return { denied: true, reason: repeated };
      }
      if (ticket.workspaceReads && event.toolName === 'task') this.#readScopes.add(ticket.call);
      return;
    }
    const prepared = this.#prepare(event, ctx, parent);
    if (!prepared || prepared === 'overflow') {
      if (!parent || prepared === 'overflow') this.#handoffs?.record('final', event.masked ? 'masked' : prepared ?? 'context');
      return { denied: false, reason: 'No reliable review context. Confirm this action.' };
    }
    const { context, ticket: ticketAtStart, registeredCommands } = prepared;
    const { signal } = ticketAtStart;
    if (this.#repeat(ticketAtStart, registeredCommands)) {
      this.#repeats++;
      return { denied: true, reason: repeated };
    }
    try {
      if (!parent && (event.toolName === 'todo' || event.toolName === 'wait')) {
        const local = await this.#bookkeeping(event, ctx);
        if (!sameCall(ticketAtStart, event, ctx) || ctx.hasPendingMessages()) return stale;
        if (local) {
          this.#skipped++;
          return;
        }
      }
      const result = await this.#judge(context, signal, 'final', event.toolName === 'task' && !parent);
      if (!sameCall(ticketAtStart, event, ctx) || ctx.hasPendingMessages()) return stale;
      if (result.source === 'model' && result.explicitProhibition) {
        this.#prohibitions.add(fingerprint(ticketAtStart, registeredCommands));
      }
      if (result.outcome !== 'allow') return { denied: result.outcome === 'deny', reason: reason(result.rationale) };
      if (!parent && event.toolName === 'task' && result.workspaceReads) this.#readScopes.add(event.toolCallId);
    } catch (error) {
      if (signal.aborted) return stale;
      throw error;
    }
  }

  observe(event: FinalToolCallEvent, ctx: ExtensionContext, record: (result: Outcome) => void): void {
    if (this.#observing) return record('busy');
    const prepared = this.#prepare(event, ctx);
    if (!prepared || prepared === 'overflow') return record('failure');
    const { context } = prepared;
    this.#observing = true;
    const { signal } = this.#turn;
    void this.#chain.review(context, signal, performance.now() + this.#timeout).then(result => {
      if (!signal.aborted) record(result.source === 'model' ? result.outcome : result.source);
    }, () => record(signal.aborted ? 'cancelled' : 'failure')).finally(() => { this.#observing = false; });
  }
}
