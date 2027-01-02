import { reconsider, runAutoReview, type Judgment, type ReviewModel } from './reviewer.ts';
import { githubReview, stockAssessment, triage } from './review-policy.ts';

type Request = Parameters<ReviewModel['complete']>[0];
type Transport = (route: string, request: Request, signal: AbortSignal) => Promise<string>;
type ReviewResult = Judgment | { source: 'failure' | 'timeout'; outcome: 'ask'; rationale: string; model?: string; overflow?: true };

const expired = Symbol('attempt deadline');

// An incomplete or ambiguous reply might contain a veto. Only transport failures may switch routes.
export class InvalidReviewReply extends Error {}
export class ReviewOverflow extends InvalidReviewReply {}

// A provider may ignore cancellation. Stop waiting independently and discard its late response.
async function attempt(send: Transport, route: string, request: Request, parent: AbortSignal,
  expiresAt: number, remaining: number): Promise<string> {
  const now = performance.now();
  const share = (expiresAt - now) / remaining;
  if (!(share > 0)) throw expired;
  const controller = new AbortController();
  const abort = () => controller.abort(parent.reason);
  const stop = Promise.withResolvers<never>();
  const signal = controller.signal;
  signal.addEventListener('abort', () => stop.reject(signal.reason), { once: true });
  parent.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(() => controller.abort(expired), Math.ceil(share));
  try {
    const response = (async () => send(route, request, signal))();
    const text = await Promise.race([stop.promise, response]);
    signal.throwIfAborted();
    if (performance.now() >= now + share) {
      controller.abort(expired);
      throw expired;
    }
    return text;
  } finally {
    clearTimeout(timer);
    parent.removeEventListener('abort', abort);
  }
}

/** One instance per session. Routes are already authorized and ordered by the host. */
export class ReviewChain {
  readonly #routes: readonly string[];
  readonly #send: Transport;
  readonly #counts = { reviews: 0, allowed: 0, denied: 0, escalated: 0, failures: 0, switches: 0,
    rechecks: 0, disputes: 0, recheckFailures: 0 };
  #lastFallback?: string;

  readonly #reference: boolean;

  constructor(routes: readonly string[], send: Transport, host: 'stock' | 'reference' = 'stock') {
    this.#reference = host === 'reference';
    this.#routes = [...new Set(routes)];
    this.#send = send;
  }

  get stats() {
    return { ...this.#counts, chain: [...this.#routes], lastFallback: this.#lastFallback };
  }

  /** expiresAt is an absolute performance.now() deadline shared by both passes. */
  async review(context: string, signal: AbortSignal, expiresAt: number, routes?: string[], task = false): Promise<ReviewResult> {
    signal.throwIfAborted();
    let index = 0;
    // Only select guidance, never infer authority from a tool argument.
    const action = this.#reference ? -1 : context.lastIndexOf('\nPlanned action JSON:\n');
    const guidance = action >= 0 && context.startsWith('\nPlanned action JSON:\n{"tool":"bash",', action) &&
      /\bgh\s+(?:pr|api)\b/.test(context.slice(action)) ? githubReview : '';
    const reviewer: ReviewModel = {
      complete: async request => {
        if (guidance) request = { ...request, system: request.system + guidance };
        if (task && !this.#reference && request.system === triage) {
          request = { ...request, system: request.system +
            '\nInclude "workspace_source_reads": true only if the operator authorized unrestricted inspection of ordinary project source by children during the read-only phase of this task. A parent assignment, ambiguity, a checkpoint or narrower file scope means false.' };
        }
        for (;;) {
          signal.throwIfAborted();
          if (!(performance.now() < expiresAt) || !Number.isFinite(expiresAt)) throw expired;
          const route = this.#routes[index];
          if (!route) throw new Error('No available reviewer');
          if (routes && routes.at(-1) !== route) routes.push(route);
          try {
            const text = await attempt(this.#send, route, request, signal, expiresAt, this.#routes.length - index);
            return { text, model: route };
          } catch (error) {
            signal.throwIfAborted();
            if (error instanceof InvalidReviewReply || index + 1 === this.#routes.length) throw error;
            if (performance.now() >= expiresAt) throw expired;
            this.#lastFallback = this.#routes[++index];
            this.#counts.switches++;
          }
        }
      },
    };
    let result: ReviewResult;
    try {
      result = await runAutoReview(reviewer, context, signal, expiresAt, this.#reference);
      if (performance.now() >= expiresAt) throw expired;
    } catch (error) {
      signal.throwIfAborted();
      if (error instanceof ReviewOverflow) {
        result = { outcome: 'ask', source: 'failure', overflow: true, rationale: 'Review exceeds the model context window.' };
      } else {
        result = error === expired || performance.now() >= expiresAt
          ? { outcome: 'ask', source: 'timeout', rationale: 'The review timed out.' }
          : { outcome: 'ask', source: 'failure', rationale: 'No reviewer could answer.' };
      }
    }
    signal.throwIfAborted();
    // Only unclear authority (not low authority or a veto) merits another look.
    // Stay on the deciding route. Reserve the tail for returning the original decision.
    const until = expiresAt - 150;
    if (result.source === 'model' && result.uncertain && until - performance.now() >= 1500) {
      const request = { context, system: stockAssessment + guidance +
        '\nCheck the exact target against direct user evidence independently. Do not infer consent from the agent.' };
      this.#counts.rechecks++;
      try {
        const reply = await attempt(this.#send, result.model, request, signal, until, 1);
        const checked = reconsider(result, reply);
        if (performance.now() < until) {
          result = checked;
          if (result.source === 'model' && result.disputed) this.#counts.disputes++;
        } else this.#counts.recheckFailures++;
      } catch {
        signal.throwIfAborted();
        this.#counts.recheckFailures++;
      }
    }
    signal.throwIfAborted();
    this.#counts.reviews++;
    if (result.source !== 'model') this.#counts.failures++;
    if (result.outcome === 'allow') this.#counts.allowed++;
    else if (result.outcome === 'deny') this.#counts.denied++;
    else this.#counts.escalated++;
    return result;
  }
}
