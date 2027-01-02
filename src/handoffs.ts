type Cause = 'context' | 'overflow' | 'no-request' | 'policy' | 'host' | 'masked' | 'model-ask' | 'timeout' | 'failure' | 'invalid' | 'stale' | 'disputed';
type Gate = 'broker' | 'final';
type Notice = { gate: Gate; cause: Cause; routes: readonly string[]; elapsedMs: number };

export class Handoffs {
  readonly #counts = new Map<Cause, number>();
  readonly #publish: (notice: Notice) => void;
  #last?: Notice;

  constructor(publish: (notice: Notice) => void) { this.#publish = publish; }

  reset(): void {
    this.#counts.clear();
    this.#last = undefined;
  }

  record(gate: Gate, cause: Cause, routes: readonly string[] = [], start?: number): void {
    this.#counts.set(cause, (this.#counts.get(cause) ?? 0) + 1);
    this.#last = { gate, cause, routes, elapsedMs: start === undefined ? 0 : Math.round(performance.now() - start) };
    this.#publish(this.#last);
  }

  lines(): string[] {
    if (!this.#last) return [];
    const { gate, cause, routes, elapsedMs } = this.#last;
    return [Array.from(this.#counts, ([key, count]) => `${key}=${count}`).join(' '),
      `${gate} · ${cause} · ${elapsedMs} ms${routes.length ? ` · ${routes.join(' → ')}` : ''}`];
  }
}
