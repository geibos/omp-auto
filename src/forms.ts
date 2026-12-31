import { createHash } from 'node:crypto';

interface Submission {
  toolCallId: string;
  isError: boolean;
  details?: unknown;
}

interface Control {
  tagName: string;
  getAttribute(name: string): string | null;
}

// Bun provides the streaming HTML parser in the OMP host. Never parse tool output as markup.
declare const HTMLRewriter: new () => {
  on(selector: string, handler: {element(field: Control): void}): {transform(html: string): string};
};

export function formFields(html: unknown): ReadonlySet<string> | undefined {
  if (typeof html !== 'string' || html.length > 12000 || typeof HTMLRewriter !== 'function') return;
  const names = new Map<string, string>();
  const values = new Set<string>();
  let valid = true, select = '';
  new HTMLRewriter().on('input,textarea,select,option,card', {element(field) {
    const tag = field.tagName;
    const name = tag === 'option' ? select : field.getAttribute('name');
    const type = tag === 'input' ? (field.getAttribute('type') ?? 'text').toLowerCase() : tag;
    if (!name || /[&\s]|password|passwd|secret|credential|token|api.?key|парол/iu.test(name) ||
        !['text','number','date','url','email','textarea','radio','checkbox','select','option','card'].includes(type)) {
      valid = false;
      return;
    }
    if (tag === 'select') select = name;
    if (tag !== 'option') {
      if (names.has(name) && (names.get(name) !== type || !['radio','checkbox'].includes(type))) valid = false;
      names.set(name, type);
    }
    if (type === 'radio' || type === 'checkbox' || tag === 'option') {
      // OMP maps an answer back to the first matching option. Implicit 'on' is ambiguous.
      const value = field.getAttribute('value');
      const key = JSON.stringify([name, value]);
      if (!value || value.includes('&') || values.has(key)) valid = false;
      values.add(key);
    }
  }}).transform(html);
  return valid && names.size ? new Set(names.keys()) : undefined;
}

function fingerprint(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

// Bind a submitted result to a built-in ask call; do not retain any answer text.
export class Forms {
  readonly #pending = new Map<string, ReadonlySet<string> | undefined>();
  readonly #submitted = new Map<string, string | null>();
  readonly #restored = new Set<string>();

  restore(id: string, digest: string): void {
    this.#submitted.set(id, digest);
    this.#restored.add(id);
  }

  restored(id: string): boolean { return this.#restored.has(id); }

  start(id: string, fields: ReadonlySet<string> | undefined): void {
    if (!id || this.#submitted.has(id) || this.#pending.has(id)) {
      this.#pending.delete(id);
      this.#submitted.set(id, null);
    } else this.#pending.set(id, fields);
  }

  cancel(): void { this.#pending.clear(); }

  finish({toolCallId, isError, details}: Submission): boolean {
    const fields = this.#pending.get(toolCallId);
    if (!this.#pending.delete(toolCallId) || isError || !details || typeof details !== 'object' ||
        ('timedOut' in details && details.timedOut !== false) || !('answers' in details) ||
        !Array.isArray(details.answers) || !details.answers.length) return false;
    const names = new Set(details.answers.map(field => field?.name));
    const valid = fields && names.size === details.answers.length && names.size === fields.size &&
      [...fields].every(name => names.has(name));
    this.#submitted.set(toolCallId, valid ? fingerprint(details) : null);
    return true;
  }

  // null means a previously witnessed selection cannot be safely reconstructed.
  read({toolCallId, isError, details}: Submission): string | null | undefined {
    const hash = this.#submitted.get(toolCallId);
    if (hash === undefined) return;
    if (!hash || isError || !details || typeof details !== 'object' || !('answers' in details) ||
        !Array.isArray(details.answers) || fingerprint(details) !== hash) return null;
    const fields = new Map<string, {question:string; answer:string; notes?: {option:string; text:string; unchosen:boolean}[]}>();
    for (const field of details.answers) {
      if (typeof field?.question !== 'string' || typeof field.answer !== 'string') return null;
      fields.set(field.name,{question:field.question,answer:field.answer});
    }
    if ('notes' in details) {
      if (!Array.isArray(details.notes)) return null;
      for (const note of details.notes) {
        const field = fields.get(note?.name);
        if (!field || note.question !== field.question || typeof note.option !== 'string' || typeof note.text !== 'string' ||
            (note.unchosen !== undefined && typeof note.unchosen !== 'boolean')) return null;
        (field.notes ??= []).push({option:note.option,text:note.text,unchosen:note.unchosen === true});
      }
    }
    const answers = [...fields.values()].filter(field => field.answer.trim() || field.notes?.length);
    return answers.length ? JSON.stringify(answers) : undefined;
  }
}
