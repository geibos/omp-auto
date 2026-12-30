import type { ExtensionContext, ToolApprovalResolvedEvent, ToolResultEvent } from '@oh-my-pi/pi-coding-agent';

interface Call {
  toolCallId: string;
  toolName: string;
  parentToolCallId?: string;
}

function usable(id: string): boolean {
  return typeof id === 'string' && id.length <= 512 && /\S/.test(id);
}

function identity({ toolCallId, toolName, parentToolCallId }: Call): string | undefined {
  if (!usable(toolCallId) || !usable(toolName) || (parentToolCallId !== undefined && !usable(parentToolCallId))) return;
  return JSON.stringify([toolCallId, toolName, parentToolCallId]);
}

/** Broker answers are not permits. Only a final pass can have an observed tool result. */
export class Outcomes {
  #session?: string;
  #agent?: string;
  readonly #answers = new Set<string>();
  readonly #seen = new Set<string>();
  readonly #pending = new Set<string>();
  readonly #approved = { local: 0, extension: 0 };
  readonly #denied = { local: 0, extension: 0 };
  #success = 0;
  #error = 0;
  #unknown = 0;
  #incomplete = false;

  reset(): void {
    this.end();
    this.#answers.clear();
    this.#session = this.#agent = undefined;
    this.#approved.local = this.#approved.extension = this.#denied.local = this.#denied.extension = 0;
    this.#success = this.#error = this.#unknown = 0;
    this.#incomplete = false;
  }

  #main(ctx: ExtensionContext, sessionId?: string): boolean {
    if (ctx.agent.kind !== 'main') return false;
    const session = ctx.sessionManager.getSessionId();
    if (!usable(session) || !usable(ctx.agent.id) || (sessionId !== undefined && sessionId !== session)) return false;
    this.#session ??= session;
    this.#agent ??= ctx.agent.id;
    return this.#session === session && this.#agent === ctx.agent.id;
  }

  #remember(ids: Set<string>, id: string): boolean {
    if (ids.has(id)) return false;
    // Never evict an identity to make room for a potentially duplicate result.
    if (ids.size >= 1024) {
      this.#incomplete = true;
      return false;
    }
    ids.add(id);
    return true;
  }

  resolved(event: ToolApprovalResolvedEvent, ctx: ExtensionContext): void {
    if ((event.by !== 'local' && event.by !== 'extension') || typeof event.approved !== 'boolean' ||
        !usable(event.sessionId) || !usable(event.approvalId) || !this.#main(ctx, event.sessionId) ||
        !this.#remember(this.#answers, event.approvalId)) return;
    const counts = event.approved ? this.#approved : this.#denied;
    counts[event.by]++;
  }

  permitted(event: Call, ctx: ExtensionContext): void {
    if (!this.#main(ctx)) return;
    const key = identity(event);
    if (key && this.#remember(this.#seen, key)) {
      this.#pending.add(key);
      return;
    }
    // Indistinguishable outstanding calls become unknown together. Keep the key retired until end().
    if (key && this.#pending.delete(key)) this.#unknown++;
    this.#unknown++;
  }

  result(event: ToolResultEvent, ctx: ExtensionContext): void {
    if (!this.#pending.size || !this.#main(ctx)) return;
    const key = identity(event);
    if (!key || !this.#pending.delete(key)) return;
    const details = event.details;
    if (details && typeof details === 'object' && 'async' in details && details.async) {
      const job = details.async;
      const state = typeof job === 'object' && 'state' in job ? job.state : undefined;
      if (state === 'failed') { this.#error++; return; }
      if (state !== 'completed') { this.#unknown++; return; }
    }
    if (event.isError === false) this.#success++;
    else if (event.isError === true) this.#error++;
    else this.#unknown++;
  }

  end(): void {
    this.#unknown += this.#pending.size;
    this.#pending.clear();
    this.#seen.clear();
  }

  lines(t: (en: string, ru: string) => string): string[] {
    const native = t('Native answers', 'Ответы OMP');
    const approved = t('approved', 'одобрено');
    const denied = t('denied', 'отказов');
    const lines = [
      `${native} · ${t('local', 'локально')}: ${approved}=${this.#approved.local} ${denied}=${this.#denied.local}`,
      `${native} · ${t('extension', 'расширение')}: ${approved}=${this.#approved.extension} ${denied}=${this.#denied.extension}`,
      `${t('Tool results after final check', 'Результаты инструментов после финальной проверки')}: ` +
        `${t('success', 'успех')}=${this.#success} ${t('error', 'ошибок')}=${this.#error} ` +
        `${t('pending', 'ожидается')}=${this.#pending.size} ${t('unknown/cancelled', 'неизвестно/отменено')}=${this.#unknown}`,
    ];
    if (this.#incomplete) lines.push(t('Outcome statistics incomplete: tracking limit reached.',
      'Статистика исходов неполная: достигнут лимит отслеживания.'));
    return lines;
  }
}
