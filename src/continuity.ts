import { createHash, randomUUID } from 'node:crypto';
import { closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync,
  renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, relative, sep } from 'node:path';
import type { ExtensionContext, SessionEntry } from '@oh-my-pi/pi-coding-agent';
import type { Forms } from './forms.ts';
import { maximumLimits } from './stock-context.ts';

// Two branch offsets and a single digest. No messages, action arguments or verdicts on disk.
const receiptSize = 40;
const sha = (text: string) => createHash('sha256').update(text).digest('hex');
function projection(ctx: ExtensionContext, branch: SessionEntry[], start: number, end: number, forms?: Forms) {
  if (start >= end || end > branch.length) return;
  const { sessionManager: sm, cwd } = ctx;
  const header = sm.getHeader();
  if (!header || header.id !== sm.getSessionId() || header.cwd !== cwd || sm.getLeafId() !== branch.at(-1)?.id) return;
  const hash = createHash('sha256').update(JSON.stringify([header.id, header.timestamp, cwd, sm.getSessionFile(), start, end]));
  const direct = new Map<number, string>();
  const answers = new Map<string, string>();
  const seen = new Set<number>();
  for (const [index, entry] of branch.entries()) {
    if (!entry.id || entry.parentId !== (index ? branch[index - 1].id : null)) return;
    if (index < end) hash.update(JSON.stringify([entry.id, entry.parentId, entry.type, entry.timestamp]));
    if (index >= start && (entry.type === 'reset_boundary' || entry.type === 'branch_summary')) return;
    if (entry.type !== 'message') continue;
    const m = entry.message;
    if (index >= start && m.role === 'toolResult' && m.toolName === 'ask') {
      if (index >= end || !forms || m.isError || !m.details || !m.toolCallId || answers.has(m.toolCallId)) return;
      const digest = sha(JSON.stringify(m.details));
      hash.update(JSON.stringify(['ask', m.toolCallId, digest]));
      answers.set(m.toolCallId, digest);
    }
    if (m.role !== 'user') continue;
    if (index < start) { seen.add(m.timestamp); continue; }
    if (index >= end || !Number.isSafeInteger(m.timestamp) || seen.has(m.timestamp) || m.attribution !== 'user' ||
        m.synthetic || m.parentIrc || m.shakeRewriteAt !== undefined || m.historyRewriteAt !== undefined ||
        ('source' in m && m.source !== 'interactive' && m.source !== 'rpc') ||
        m.richText?.some(p => typeof p !== 'string' && p.type !== 'md' && p.type !== 'image')) return;
    let text: string | undefined;
    if (typeof m.content === 'string') text = m.content;
    else for (const part of m.content) {
      if (part.type === 'image') continue;
      if (part.type !== 'text' || text !== undefined) return;
      text = part.text;
    }
    if (!text?.trim() || text.length > maximumLimits.userChars || direct.size >= 1024) return;
    const digest = sha(text);
    seen.add(m.timestamp);
    direct.set(m.timestamp, digest);
    hash.update(JSON.stringify([m.timestamp, digest]));
  }
  return { direct, answers, digest: hash.digest() };
}

function pathInfo(ctx: ExtensionContext, profile: string, create: boolean) {
  const file = ctx.sessionManager.getSessionFile();
  if (ctx.agent.kind !== 'main' || !file || !isAbsolute(file) || !isAbsolute(profile) || !isAbsolute(ctx.cwd)) return;
  const root = realpathSync(profile);
  const rel = relative(realpathSync(ctx.cwd), root);
  if (lstatSync(profile).isSymbolicLink() || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel))) return;
  const dir = join(root, 'omp-auto-continuity');
  if (create) mkdirSync(dir, { recursive: true, mode: 0o700 });
  const stat = lstatSync(dir, {throwIfNoEntry:false});
  if (!stat) return;
  if (!stat.isDirectory() || (stat.mode & 0o077) || stat.uid !== process.getuid?.()) throw new Error('Unsafe directory');
  const target = join(dir, sha(ctx.sessionManager.getSessionId()));
  const info = lstatSync(target, {throwIfNoEntry:false});
  if (!info && !create) return;
  if (info && (!info.isFile() || info.uid !== stat.uid || info.nlink !== 1 || (info.mode & 0o077))) throw new Error('Unsafe receipt');
  return { target, info };
}

export class Continuity {
  readonly #profile: string;
  #warned = false;
  #untrusted = false;
  get untrusted(): boolean { return this.#untrusted; }
  constructor(profile: string) { this.#profile = profile; }

  #warn(ctx: ExtensionContext): void {
    if (this.#warned || !ctx.hasUI) return;
    this.#warned = true;
    ctx.ui.notify(this.#untrusted
      ? 'omp-auto: restart evidence changed. Human review required. Start a new session and restate your limits.'
      : 'omp-auto: private restart evidence unavailable. Restate constraints after restarting.', 'warning');
  }

  remember(ctx: ExtensionContext, direct: ReadonlyMap<number,string>, forms?: Forms): boolean {
    if (!direct.size || this.#untrusted) return false;
    try {
      const branch = ctx.sessionManager.getBranch();
      const start = branch.findIndex(e => e.type === 'message' && e.message.role === 'user' && direct.has(e.message.timestamp));
      if (start < 0) return false;
      const snapshot = projection(ctx, branch, start, branch.length, forms);
      // A form in the journal is insufficient: only a submission witnessed in this live chain may be sealed.
      if (snapshot?.answers.size) {
        for (let i = start; i < branch.length; i++) {
          const entry = branch[i];
          if (entry.type === 'message' && entry.message.role === 'toolResult' &&
              entry.message.toolName === 'ask' && !forms?.read(entry.message)) return false;
        }
      }
      if (!snapshot || direct.size !== snapshot.direct.size) return false;
      for (const [time, digest] of direct) if (snapshot.direct.get(time) !== digest) return false;
      const path = pathInfo(ctx, this.#profile, true);
      if (!path) return false;
      const receipt = Buffer.alloc(receiptSize);
      receipt.writeUInt32BE(start);
      receipt.writeUInt32BE(branch.length, 4);
      snapshot.digest.copy(receipt,8);
      const tmp = `${path.target}.${randomUUID()}`;
      const fd = openSync(tmp, 'wx', 0o600);
      try {
        try { writeFileSync(fd, receipt); } finally { closeSync(fd); }
        renameSync(tmp, path.target);
        return true;
      } catch (error) {
        unlinkSync(tmp);
        throw error;
      }
    } catch { this.#warn(ctx); return false; }
  }

  restore(ctx: ExtensionContext, forms?: Forms): Map<number,string> {
    const empty = new Map<number,string>();
    try {
      const path = pathInfo(ctx, this.#profile, false);
      if (!path?.info) return empty;
      this.#untrusted = true;
      const fd = openSync(path.target, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
      try {
        const stat = fstatSync(fd);
        if (stat.dev !== path.info.dev || stat.ino !== path.info.ino || stat.size !== receiptSize) return empty;
        const receipt = readFileSync(fd);
        const snapshot = projection(ctx, ctx.sessionManager.getBranch(), receipt.readUInt32BE(), receipt.readUInt32BE(4), forms);
        if (!snapshot?.digest.equals(receipt.subarray(8))) return empty;
        for (const [id,digest] of snapshot.answers) forms?.restore(id,digest);
        this.#untrusted = false;
        return snapshot.direct;
      } finally { closeSync(fd); }
    } catch { this.#untrusted = true; return empty; }
    finally { if (this.#untrusted) this.#warn(ctx); }
  }
}
