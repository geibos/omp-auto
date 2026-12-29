import { createHash } from 'node:crypto';
import type { ExtensionContext, FinalToolCallEvent, ToolApprovalRequestedEvent, ToolApprovalResolvedEvent } from '@oh-my-pi/pi-coding-agent';
import type { ReviewChain } from './review-chain.ts';
import { stockContext } from './stock-context.ts';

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

/** One session's decisions. A resolved approval can suppress a second model call, never a local veto. */
export class StockReview {
  readonly #chain: ReviewChain;
  readonly #timeout: number;
  readonly #pending = new Map<string, Ticket>();
  readonly #dispatch = new Map<string, Ticket>();
  readonly #direct = new Map<number, string>();
  #turn = new AbortController();
  #observing = false;

  constructor(config: { chain: ReviewChain; timeoutMs: number }) {
    this.#chain = config.chain;
    this.#timeout = config.timeoutMs;
  }

  get stats() { return this.#chain.stats; }

  delivered(timestamp: number, text: string): void {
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
  }

  /** True only when the broker accepted this reviewer's denial. */
  async request(event: ToolApprovalRequestedEvent, ctx: ExtensionContext): Promise<boolean> {
    if (!ctx.hasUI || !event.answerable || event.source !== 'mode' || event.masked !== false || event.safetyChecks ||
      event.signal?.aborted || event.sessionId !== ctx.sessionManager.getSessionId() || ctx.hasPendingMessages()) return false;
    const context = stockContext(ctx, event.toolName, event.input, this.#verified);
    if (!context) return false;
    const signal = event.signal ? AbortSignal.any([this.#turn.signal, event.signal]) : this.#turn.signal;
    const ticket: Ticket = { session: event.sessionId, agent: ctx.agent.id, cwd: ctx.cwd, mode: ctx.getApprovalMode(),
      tool: event.toolName, call: event.toolCallId, input: JSON.stringify(event.input), answered: false, signal };
    const id = event.approvalId;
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
    const context = !event.masked && stockContext(ctx, event.toolName, event.input, this.#verified);
    if (!context) return { denied: false, reason: 'No reliable review context. Confirm this action.' };
    const { signal } = this.#turn;
    const ticketAtStart: Ticket = { session: ctx.sessionManager.getSessionId(), agent: ctx.agent.id, cwd: ctx.cwd,
      mode: ctx.getApprovalMode(), tool: event.toolName, call: event.toolCallId, input: JSON.stringify(event.input),
      answered: false, signal };
    try {
      const result = await this.#chain.review(context, signal, performance.now() + this.#timeout);
      if (!sameCall(ticketAtStart, event, ctx) || ctx.hasPendingMessages()) return stale;
      if (result.outcome !== 'allow') return { denied: result.outcome === 'deny', reason: reason(result.rationale) };
    } catch (error) {
      if (signal.aborted) return stale;
      throw error;
    }
  }

  observe(event: FinalToolCallEvent, ctx: ExtensionContext, record: (result: Outcome) => void): void {
    if (this.#observing) return record('busy');
    const context = !event.masked && stockContext(ctx, event.toolName, event.input, this.#verified);
    if (!context) return record('failure');
    this.#observing = true;
    const { signal } = this.#turn;
    void this.#chain.review(context, signal, performance.now() + this.#timeout).then(result => {
      if (!signal.aborted) record(result.source === 'model' ? result.outcome : result.source);
    }, () => record(signal.aborted ? 'cancelled' : 'failure')).finally(() => { this.#observing = false; });
  }
}
