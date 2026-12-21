function category(name: string) {
  if (name.startsWith('mcp__')) return 'mcp';
  switch (name) {
    case 'bash': case 'eval': case 'task': case 'read': case 'write': case 'edit': return name;
    default: return 'other';
  }
}

type Category = ReturnType<typeof category>;

export class Observation {
  private readonly pending = new Set<string>();
  private readonly groups = new Map<Category, { calls: number; requests: number }>();
  private approved = 0;
  private denied = 0;
  private nested = 0;
  private hostOnly = 0;
  private extensionAnswers = 0;
  private incomplete = false;

  private group(name: string) {
    const key = category(name);
    let counts = this.groups.get(key);
    if (!counts) {
      counts = { calls: 0, requests: 0 };
      this.groups.set(key, counts);
    }
    return counts;
  }

  call(name: string, nested: boolean): void {
    this.group(name).calls++;
    if (nested) this.nested++;
  }

  request(id: string, name: string, answerable: boolean): void {
    if (this.pending.has(id)) return;
    if (this.pending.size >= 1024) {
      this.incomplete = true;
      return;
    }
    this.pending.add(id);
    this.group(name).requests++;
    if (!answerable) this.hostOnly++;
  }

  resolve(id: string, approved: boolean, by: 'extension' | 'local'): void {
    if (!this.pending.delete(id)) return;
    if (approved) this.approved++;
    else this.denied++;
    if (by === 'extension') this.extensionAnswers++;
  }

  reset(): void {
    this.pending.clear();
    this.groups.clear();
    this.approved = this.denied = this.nested = this.hostOnly = this.extensionAnswers = 0;
    this.incomplete = false;
  }

  summary(): string {
    let calls = 0, requests = 0;
    const lines = [];
    for (const [key, counts] of this.groups) {
      calls += counts.calls;
      requests += counts.requests;
      lines.push(`${key}: calls=${counts.calls} requests=${counts.requests}`);
    }
    return ['omp-auto: shadow (observation only)',
      `calls=${calls} requests=${requests} approved=${this.approved} denied=${this.denied} pending=${this.pending.size}`,
      `nested=${this.nested} hostOnly=${this.hostOnly} extensionAnswers=${this.extensionAnswers} incomplete=${this.incomplete}`,
      ...lines].join('\n');
  }
}
