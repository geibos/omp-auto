export type Restriction = 'ask' | 'deny';

export function decision(policy: Restriction | undefined, task: Restriction | undefined, risk?: string):
  { denied: boolean; reason: string } | undefined {
  if (policy === 'deny') return { denied: true, reason: 'Запрет оператора' };
  if (task === 'deny') return { denied: true, reason: 'Запрет в текущем поручении' };
  if (risk) return { denied: false, reason: risk };
  if (policy === 'ask') return { denied: false, reason: 'Подтверждение по правилу оператора' };
  if (task === 'ask') return { denied: false, reason: 'Подтверждение по поручению' };
}

export class Refusals {
  private consecutive = 0;
  private total = 0;
  progress(): void { this.consecutive = 0; }
  reset(): void { this.total = this.consecutive = 0; }
  deny(): boolean {
    this.consecutive++;
    this.total++;
    return this.consecutive >= 3 || this.total >= 20;
  }
}

export function operatorRules(raw: string | undefined): (name: string) => Restriction | undefined {
  const rules = new Map<string, Restriction>();
  const invalid = new Error('Invalid OMP_AUTO_RULES: expected {"deny":["tool"],"ask":["tool"]}');
  let data: unknown;
  try { data = JSON.parse(raw ?? '{}'); } catch { throw invalid; }
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw invalid;
  for (const [action, names] of Object.entries(data)) {
    if ((action !== 'deny' && action !== 'ask') || !Array.isArray(names)) throw invalid;
    for (const name of names) {
      if (typeof name !== 'string' || !/^[\w.-]+$/.test(name)) throw invalid;
      if (rules.get(name) !== 'deny') rules.set(name, action);
    }
  }
  return name => rules.get(name);
}
