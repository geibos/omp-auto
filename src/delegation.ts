import type { ExtensionAPI, ExtensionContext, FinalToolCallEvent } from '@oh-my-pi/pi-coding-agent';
import { localSource, sourceRoot } from './local-source.ts';
import { critical } from './critical.ts';
import type { Intent } from './intent.ts';
import type { StockReview } from './stock-review.ts';

interface Parent {
  ctx: ExtensionContext;
  session: string;
  cwd: string;
  review: StockReview;
  intent: Intent;
  root?: string;
  signal: AbortSignal;
}

// OMP rebinds factories per task but shares the artifact manager by identity. A file path,
// subagent name or parent-authored task description is not evidence of a live delegation.
const owners = new WeakMap<object, Map<string, Parent | null>>();
const expired = { denied: true, reason: 'No live operator request for this delegated action' };

export class Delegations {
  #turn = new AbortController();
  #owned?: Map<string, Parent | null>;

  open(ctx: ExtensionContext, call: string, review: StockReview, intent: Intent): void {
    const root = ctx.sessionManager.getArtifactManager?.();
    if (!root || !call || ctx.agent.kind !== 'main') return;
    const active = owners.get(root) ?? new Map<string, Parent | null>();
    owners.set(root, active);
    this.#owned = active;
    const key = JSON.stringify([ctx.agent.id, call]);
    if (active.has(key)) active.set(key, null);
    else if (active.size < 256) active.set(key, {ctx, session:ctx.sessionManager.getSessionId(), cwd:ctx.cwd,
      review, intent, root: review.hasReadScope(call) ? sourceRoot(ctx.cwd) : undefined, signal:this.#turn.signal});
  }

  close(): void {
    if (!this.#owned) return;
    this.#turn.abort();
    for (const [key, lease] of this.#owned) {
      if (lease?.signal === this.#turn.signal) this.#owned.set(key, null);
    }
    this.#turn = new AbortController();
    this.#owned = undefined;
  }

  static async check(ctx: ExtensionContext, event: FinalToolCallEvent, registry?: Pick<ExtensionAPI,'getAllTools'>) {
    if (ctx.agent.kind !== 'sub' || !ctx.agent.parentId || !ctx.agent.depth) return expired;
    const active = owners.get(ctx.sessionManager.getArtifactManager?.());
    if (!active) return expired;
    const branch = ctx.sessionManager.getBranch();
    const init = branch.findLast(entry => entry.type === 'session_init');
    if (!init?.parentToolCallId) return expired;
    const key = JSON.stringify([ctx.agent.parentId, init.parentToolCallId]);
    const parent = active.get(key);
    if (!parent) return expired;
    const live = () => !parent.signal.aborted && active.get(key) === parent && !parent.ctx.hasPendingMessages() &&
      parent.ctx.sessionManager.getSessionId() === parent.session && parent.ctx.cwd === parent.cwd &&
      !ctx.sessionManager.getBranch().some(entry => entry.type === 'message' && entry.message.role === 'user' &&
        !entry.message.synthetic && !entry.message.parentIrc && entry.message.attribution !== 'agent');
    if (!live() || parent.intent.predict(event.toolName, critical(event.toolName, event.input))) return expired;
    // A tool inventory is not a record of effects. End the read phase at the first
    // non-read proposal, even when it is concurrent, failed, or no longer visible after compaction.
    if (parent.root && event.toolName === 'read' && !init.isolated && ctx.cwd === parent.cwd && !ctx.hasPendingMessages() &&
        !branch.some(entry => entry.type === 'compaction' || entry.type === 'branch_summary' || entry.type === 'reset_boundary' ||
          (entry.type === 'message' && entry.message.role === 'assistant' && entry.message.content.some(block =>
            block.type === 'toolCall' && block.name !== 'read'))) &&
        localSource(ctx.cwd, parent.root, event, registry) && parent.review.acceptsSourceRead(parent.ctx, init.parentToolCallId)) return;
    const verdict = await parent.review.final(event, ctx, parent.ctx);
    return live() ? verdict : expired;
  }
}
