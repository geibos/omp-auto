import { runAutoReview, type Judgment, type ReviewModel } from './reviewer.ts';

type Request = Parameters<ReviewModel['complete']>[0];
type Transport = (route: string, request: Request, signal: AbortSignal) => Promise<string>;
type ReviewResult = Judgment | { source: 'failure' | 'timeout'; outcome: 'ask'; rationale: string; model?: string };

const expired = Symbol('attempt deadline');

// An incomplete or ambiguous reply might contain a veto. Only transport failures may switch routes.
export class InvalidReviewReply extends Error {}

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
  readonly #counts = { reviews: 0, allowed: 0, denied: 0, escalated: 0, failures: 0, switches: 0 };
  #lastFallback?: string;

  constructor(routes: readonly string[], send: Transport) {
    this.#routes = [...new Set(routes)];
    this.#send = send;
  }

  get stats() {
    return { ...this.#counts, chain: [...this.#routes], lastFallback: this.#lastFallback };
  }

  /** expiresAt is an absolute performance.now() deadline shared by both passes. */
  async review(context: string, signal: AbortSignal, expiresAt: number): Promise<ReviewResult> {
    signal.throwIfAborted();
    let index = 0;
    const reviewer: ReviewModel = {
      complete: async request => {
        for (;;) {
          signal.throwIfAborted();
          if (!(performance.now() < expiresAt) || !Number.isFinite(expiresAt)) throw expired;
          const route = this.#routes[index];
          if (!route) throw new Error('No available reviewer');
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
      result = await runAutoReview(reviewer, context, signal, expiresAt);
      if (performance.now() >= expiresAt) throw expired;
    } catch (error) {
      signal.throwIfAborted();
      result = error === expired || performance.now() >= expiresAt
        ? { outcome: 'ask', source: 'timeout', rationale: 'The review timed out.' }
        : { outcome: 'ask', source: 'failure', rationale: 'No reviewer could answer.' };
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
