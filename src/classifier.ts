import { decide, type Effect, type Request } from './policy.ts';

export type Mode = 'rules' | 'one-pass' | 'two-pass';
export type Classifier = (input: string, pass: 1 | 2, signal: AbortSignal) => Promise<unknown>;
type Failure = 'missing' | 'invalid' | 'unavailable' | 'timeout' | 'cancelled' | 'input-limit';
type Token = 'allow' | 'ask' | 'deny' | 'uncertain';
type Prediction = { calls: number; bytes: number } & (
  | { status: 'rule'; decision: Request['host']; reason: string }
  | { status: 'classified'; decision: 'ask' | 'deny'; reason: Token }
  | { status: Failure; decision: null }
);

const maxBytes = 4096;
const maxTimeMs = 250;

function classifierInput(request: Request): string | undefined {
  // The JSON keys and punctuation alone cost at least 48 bytes per effect.
  // UTF-16 length is a lower bound on encoded bytes, even before JSON escaping.
  let remaining = maxBytes - (request.effects.length + request.grants.length) * 48;
  if (remaining < 0) return;
  const facts: { effects: Effect[]; grants: Effect[] } = { effects: [], grants: [] };
  for (const field of ['effects', 'grants'] as const) {
    for (const { kind, target, destination, trust, irreversible } of request[field]) {
      remaining -= kind.length + target.length + (destination?.length ?? 0) + trust.length;
      if (remaining < 0) return;
      facts[field].push({ kind, target, destination, trust, irreversible });
    }
  }
  return JSON.stringify(facts);
}

// Offline protocol only. queuedAt is the monotonic timestamp at submission, not dispatch.
export async function predict(request: Request, mode: Mode, classify: Classifier,
  { signal, queuedAt = performance.now() }: { signal?: AbortSignal; queuedAt?: number } = {},
): Promise<Prediction> {
  const rule = decide(request);
  // An ungranted effect may precede an irreversible or incomplete one in a compound call.
  if (mode === 'rules' || rule.reason !== 'ungranted' || request.effects.some(effect =>
    effect.irreversible || !effect.target.trim() || (effect.kind === 'send' && !effect.destination?.trim()))) {
    return { ...rule, status: 'rule', calls: 0, bytes: 0 };
  }

  let calls = 0, bytes = 0;
  const fail = (status: Failure): Prediction => ({ status, decision: null, calls, bytes });
  const deadline = Math.min(queuedAt, performance.now()) + maxTimeMs;
  if (signal?.aborted) return fail('cancelled');
  if (!(performance.now() < deadline)) return fail('timeout');
  const input = classifierInput(request);
  if (input === undefined) return fail('input-limit');
  const size = Buffer.byteLength(input);
  if (size > maxBytes) return fail('input-limit');

  const controller = new AbortController();
  const stopped = Promise.withResolvers<void>();
  const stop = () => {
    controller.abort();
    stopped.resolve();
  };
  signal?.addEventListener('abort', stop, { once: true });
  const timer = setTimeout(stop, Math.ceil(deadline - performance.now()));
  try {
    let pass: 1 | 2 = 1;
    while (true) {
      if (signal?.aborted) return fail('cancelled');
      if (performance.now() >= deadline) return fail('timeout');
      if (bytes + size > maxBytes) return fail('input-limit');
      calls++;
      bytes += size;
      let token: unknown;
      try {
        token = await Promise.race([classify(input, pass, controller.signal), stopped.promise]);
      } catch {
        if (signal?.aborted) return fail('cancelled');
        if (controller.signal.aborted || performance.now() >= deadline) return fail('timeout');
        return fail('unavailable');
      }
      if (signal?.aborted) return fail('cancelled');
      if (controller.signal.aborted || performance.now() >= deadline) return fail('timeout');
      if (token == null || token === '') return fail('missing');
      if (token !== 'allow' && token !== 'ask' && token !== 'deny' && token !== 'uncertain') {
        return fail('invalid');
      }
      if (token === 'uncertain' && mode === 'two-pass' && pass === 1) {
        pass = 2;
        continue;
      }
      // A classifier cannot supply a missing human grant.
      return { status: 'classified', reason: token, decision: token === 'deny' ? 'deny' : 'ask', calls, bytes };
    }
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', stop);
  }
}
