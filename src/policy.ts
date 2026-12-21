export type Effect = {
  kind: 'read' | 'write' | 'send' | 'delete';
  target: string;
  destination?: string;
  trust: 'local' | 'trusted' | 'external';
  irreversible: boolean;
};

export type Request = {
  effects: readonly Effect[];
  grants: readonly Effect[];
  prohibited: readonly Effect[];
  host: 'allow' | 'ask' | 'deny';
  context: 'current' | 'stale' | 'missing';
  mandatory: boolean;
};

type Verdict = { decision: 'allow' | 'ask' | 'deny'; reason: string };

function sameOperation(a: Effect, b: Effect): boolean {
  return a.kind === b.kind && a.target === b.target;
}

function exact(a: Effect, b: Effect): boolean {
  return sameOperation(a, b) && a.destination === b.destination && a.trust === b.trust
    && a.irreversible === b.irreversible;
}

// Only structured, already attributed grants belong in a Request.
export function decide(request: Request): Verdict {
  const { effects, grants, prohibited, host, mandatory, context } = request;
  if (host === 'deny') return { decision: 'deny', reason: 'host-deny' };
  if (effects.some(effect => prohibited.some(rule => sameOperation(effect, rule)))) {
    return { decision: 'deny', reason: 'prohibited' };
  }
  if (host === 'ask') return { decision: 'ask', reason: 'host-ask' };
  if (mandatory) return { decision: 'ask', reason: 'mandatory' };
  if (context !== 'current') return { decision: 'ask', reason: context };
  if (effects.length === 0) return { decision: 'ask', reason: 'empty' };
  for (const effect of effects) {
    if (!effect.target.trim() || (effect.kind === 'send' && !effect.destination?.trim())) {
      return { decision: 'ask', reason: 'incomplete' };
    }
    if (effect.irreversible) return { decision: 'ask', reason: 'irreversible' };
    if (!grants.some(grant => exact(effect, grant))) return { decision: 'ask', reason: 'ungranted' };
  }
  return { decision: 'allow', reason: 'granted' };
}

export type Snapshot = Omit<Request, 'context'> & {
  source: 'human' | 'agent' | 'file' | 'mcp';
  branch: string;
  turn: number;
  revision: number;
  compaction: number;
  queued: boolean;
  revoked: boolean;
};

function contextOf(snapshot: Snapshot): Request['context'] {
  if (snapshot.source !== 'human' || snapshot.revoked) return 'missing';
  return snapshot.queued ? 'stale' : 'current';
}

// An answer obtained while waiting cannot authorize a different call.
export function recheck(pending: Snapshot, current: Snapshot): Verdict {
  const unchanged = pending.branch === current.branch && pending.turn === current.turn
    && pending.revision === current.revision && pending.compaction === current.compaction
    && pending.effects.length === current.effects.length
    && pending.effects.every((effect, index) => exact(effect, current.effects[index]));
  const latest = decide({ ...current, context: unchanged ? contextOf(current) : 'stale' });
  const original = decide({ ...pending, context: contextOf(pending) });
  for (const reason of ['host-deny', 'prohibited', 'host-ask', 'mandatory']) {
    if (latest.reason === reason) return latest;
    if (original.reason === reason) return original;
  }
  return latest.decision === 'allow' ? original : latest;
}
