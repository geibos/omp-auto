import { createHash } from 'node:crypto';
import type { ExtensionAPI, ExtensionContext, FinalToolCallEvent, ToolApprovalRequestedEvent, ToolApprovalResolvedEvent } from '@oh-my-pi/pi-coding-agent';
import type { ReviewChain } from './review-chain.ts';
import { HistoryIndex, stockContext } from './stock-context.ts';

const repeated = 'The current request still prohibits this action.';
type Registry = Pick<ExtensionAPI, 'getActiveTools' | 'getAllTools'>;

interface Ticket {
  session: string;
  agent: string;
  cwd: string;
  mode: string | undefined;
  tool: string;
  call: string;
  input: string;
  answered: boolean;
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
  readonly #direct = new Map<number, string>();
  #turn = new AbortController();
  #observing = false;
  readonly #index = new HistoryIndex();
  readonly #registry?: Registry;
  readonly #prohibitions = new Set<string>();
  #repeats = 0;

  constructor(config: { chain: ReviewChain; timeoutMs: number }, registry?: Registry) {
    this.#registry = registry;
    this.#chain = config.chain;
    this.#timeout = config.timeoutMs;
  }

  get stats() { return { ...this.#chain.stats, repeatedDenials: this.#repeats }; }

  delivered(timestamp: number, text: string): void {
    this.#prohibitions.clear();
    this.#direct.set(timestamp, createHash('sha256').update(text).digest('hex'));
  }

  readonly #verified = (timestamp: number, text: string) => {
    const expected = this.#direct.get(timestamp);
    return expected !== undefined && expected === createHash('sha256').update(text).digest('hex');
  };

  invalidate(): void {
    this.#turn.abort();
    this.#turn = new AbortController();
    this.#pending.clear();
    this.#dispatch.clear();
    this.#prohibitions.clear();
  }

  #prepare(event: Call, ctx: ExtensionContext) {
    if (event.masked !== false) return;
    const registeredCommands = registeredHelp(this.#registry, event.toolName, event.input);
    const context = stockContext(ctx, event.toolName, event.input, this.#verified, { index: this.#index, registeredCommands });
    if (!context) return;
    const parent = this.#turn.signal;
    const signal = 'signal' in event && event.signal ? AbortSignal.any([parent, event.signal]) : parent;
    const ticket: Ticket = { session: ctx.sessionManager.getSessionId(), agent: ctx.agent.id, cwd: ctx.cwd,
      mode: ctx.getApprovalMode(), tool: event.toolName, call: event.toolCallId, input: JSON.stringify(event.input),
      answered: false, signal };
    return { ticket, context, registeredCommands };
  }

  #repeat(ticket: Ticket, commands: readonly string[]): boolean {
    return this.#prohibitions.size > 0 && this.#prohibitions.has(fingerprint(ticket, commands));
  }

  /** True only when the broker accepted this reviewer's denial. */
  async request(event: ToolApprovalRequestedEvent, ctx: ExtensionContext): Promise<boolean> {
    if (!ctx.hasUI || !event.answerable || event.source !== 'mode' || event.masked !== false || event.safetyChecks ||
      event.signal?.aborted || event.sessionId !== ctx.sessionManager.getSessionId() || ctx.hasPendingMessages()) return false;
    const prepared = this.#prepare(event, ctx);
    if (!prepared) return false;
    const { context, ticket, registeredCommands } = prepared;
    const { signal } = ticket;
    const id = event.approvalId;
    if (this.#repeat(ticket, registeredCommands)) {
      const accepted = ctx.resolveToolApproval(id, 'deny', { reason: repeated });
      if (accepted) this.#repeats++;
      return accepted;
    }
    this.#pending.set(id, ticket);
    event.signal?.addEventListener('abort', () => {
      this.#pending.delete(id);
      if (this.#dispatch.get(ticket.call) === ticket) this.#dispatch.delete(ticket.call);
    }, { once: true });
    try {
      const result = await this.#chain.review(context, signal, performance.now() + this.#timeout);
      if (signal.aborted || this.#pending.get(id) !== ticket || ctx.hasPendingMessages() || !sameCall(ticket, event, ctx)) {
        this.#pending.delete(id);
        return false;
      }
      if (result.source !== 'model' || result.outcome === 'ask') return false; // OMP opens its own dialog.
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
    // The final event lacks approvalId. Never use a provider's call ID alone as evidence of consent.
    if (this.#dispatch.has(ticket.call)) this.#dispatch.delete(ticket.call);
    else this.#dispatch.set(ticket.call, ticket);
  }

  finish(call: string): void { this.#dispatch.delete(call); }

  async final(event: FinalToolCallEvent, ctx: ExtensionContext): Promise<{ denied: boolean; reason: string } | undefined> {
    const ticket = this.#dispatch.get(event.toolCallId);
    this.#dispatch.delete(event.toolCallId);
    const stale = { denied: true, reason: 'Review expired. Check the current request.' };
    if (ctx.hasPendingMessages()) return stale;
    if (ticket && sameCall(ticket, event, ctx)) return;
    const prepared = this.#prepare(event, ctx);
    if (!prepared) return { denied: false, reason: 'No reliable review context. Confirm this action.' };
    const { context, ticket: ticketAtStart, registeredCommands } = prepared;
    const { signal } = ticketAtStart;
    if (this.#repeat(ticketAtStart, registeredCommands)) {
      this.#repeats++;
      return { denied: true, reason: repeated };
    }
    try {
      const result = await this.#chain.review(context, signal, performance.now() + this.#timeout);
      if (!sameCall(ticketAtStart, event, ctx) || ctx.hasPendingMessages()) return stale;
      if (result.source === 'model' && result.explicitProhibition) {
        this.#prohibitions.add(fingerprint(ticketAtStart, registeredCommands));
      }
      if (result.outcome !== 'allow') return { denied: result.outcome === 'deny', reason: reason(result.rationale) };
    } catch (error) {
      if (signal.aborted) return stale;
      throw error;
    }
  }

  observe(event: FinalToolCallEvent, ctx: ExtensionContext, record: (result: Outcome) => void): void {
    if (this.#observing) return record('busy');
    const prepared = this.#prepare(event, ctx);
    if (!prepared) return record('failure');
    const { context } = prepared;
    this.#observing = true;
    const { signal } = this.#turn;
    void this.#chain.review(context, signal, performance.now() + this.#timeout).then(result => {
      if (!signal.aborted) record(result.source === 'model' ? result.outcome : result.source);
    }, () => record(signal.aborted ? 'cancelled' : 'failure')).finally(() => { this.#observing = false; });
  }
}
