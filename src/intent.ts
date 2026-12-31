import { createHash } from 'node:crypto';
import type { Restriction } from './rules.ts';
import { deletion } from './critical.ts';

// Only whole, standalone directives. No positive grant is inferred from natural language.
function constraints(text: string) {
  let noDelete = false, noWrite = false, askWrite = false;
  for (const sentence of text.toLowerCase().split(/[.!?;\n]/)) {
    switch (sentence.trim()) {
      case 'не удаляй файлы': case 'ничего не удаляй': case 'do not delete files':
        noDelete = true; break;
      case 'не изменяй файлы': case 'ничего не записывай': case 'do not write files':
      case 'do not modify files': case 'только чтение': case 'read only':
        noWrite = noDelete = true; break;
      case 'перед записью спроси': case 'сначала спроси перед записью': case 'ask before writing':
        askWrite = true; break;
    }
  }
  return { noDelete, noWrite, askWrite };
}

function fingerprint(text: string) {
  return createHash('sha256').update(text.trim()).digest('hex');
}

export class Intent {
  private current = constraints('');
  private readonly queued: { id: string; rules: ReturnType<typeof constraints> }[] = [];

  submit(text: string, source: 'rpc' | 'interactive' | 'extension'): void {
    if (source === 'extension' || !text.trim() || /^\/omp-auto(?:\s|$)/.test(text.trimStart())) return;
    if (this.queued.length >= 32) this.invalidate();
    this.queued.push({ id: fingerprint(text), rules: constraints(text) });
  }

  deliver(text: string): boolean {
    if (!this.queued.length) return false;
    const id = fingerprint(text);
    const index = this.queued.findIndex(item => item.id === id);
    if (index < 0) return false;
    this.current = this.queued[index].rules;
    // A steer can overtake a follow-up. Keep the still-undelivered restrictions.
    this.queued.splice(index, 1);
    return true;
  }

  invalidate(): void { this.queued.length = 0; }
  reset(): void { this.invalidate(); this.current = constraints(''); }

  predict(tool: string, risk?: string): Restriction | undefined {
    const files = /^(write|edit|apply_patch|ast_edit)$/.test(tool);
    if (this.current.noDelete && risk === deletion) return 'deny';
    if (files && this.current.noWrite) return 'deny';
    if (files && this.current.askWrite) return 'ask';
  }
}
