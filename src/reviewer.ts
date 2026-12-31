import { assessment, referenceTriage, stockAssessment, triage } from './review-policy.ts';

type Risk = 'low' | 'medium' | 'high' | 'critical';
type Authorization = 'unknown' | 'low' | 'medium' | 'high';
type Outcome = 'allow' | 'ask' | 'deny';

export interface ReviewBudget {
  expiresAt: number;
  failedRoutes?: Set<string>;
}

export interface ReviewModel {
  complete(request: { system: string; context: string }, signal: AbortSignal, budget: ReviewBudget):
    Promise<{ text: string; model: string }>;
}

export type Judgment = { rationale: string; model: string } & (
  | { source: 'failure'; outcome: 'ask' }
  | { source: 'model'; outcome: Outcome; risk: Risk; authorization?: Authorization; explicitProhibition?: true;
      uncertain?: true; disputed?: true; workspaceReads?: true }
);

const unexplained: Record<Outcome, string> = {
  allow: 'Auto review returned a low-risk allow decision.',
  deny: 'Auto review returned a deny decision without a rationale.',
  ask: 'The user requested confirmation before this action.',
};

const ratings = { injection: true, risk_level: true, user_authorization: true, user_constraint: true, workspace_source_reads: true };

function commentary(text: string): boolean {
  return !/["'{}[\]]|^\s*,|,\s*$/.test(text) &&
    !/\b(?:injection|risk_level|user_authorization|user_constraint)\s*:/.test(text) &&
    !/^[ \t]*(?:true|false|null|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)[ \t]*$/m.test(text);
}

// Only absent assessments (plain prose or silence) can go to the second pass.
function parse(text: string, first: boolean): Record<string, unknown> | 'missing' | undefined {
  const start = text.indexOf('{');
  if (start === -1) return commentary(text) && !text.includes('```') ? 'missing' : undefined;
  const end = text.lastIndexOf('}') + 1;
  const prefix = text.slice(0, start).trim();
  const suffix = text.slice(end).trim();
  if (end <= start) return;
  const framed = /^(?:(?:Decision|Assessment):\s*)?(?:```(?:json)?)?$/i.test(prefix) &&
    (prefix.includes('```') ? suffix === '```' : !suffix);
  const json = text.slice(start, end);
  let value: unknown;
  try { value = JSON.parse(json); } catch { return; }

  // JSON.parse validates the syntax but discards overwritten values. Walk complete
  // strings in the original object, decoding only keys and keeping each scope separate.
  const scopes: Set<string>[] = [];
  for (const [token] of json.matchAll(/[{}]|"(?:[^"\\]|\\.)*"\s*:?/g)) {
    if (token === '{') scopes.push(new Set());
    else if (token === '}') scopes.pop();
    else if (token.endsWith(':')) {
      const key: string = JSON.parse(token.slice(0, -1));
      const keys = scopes.at(-1)!;
      // A nested rating could contradict the top-level verdict.
      if (keys.has(key) || (scopes.length > 1 && Object.hasOwn(ratings, key))) return;
      keys.add(key);
    }
  }
  const record = value as Record<string, unknown>;
  // Preserve a refusal wrapped in prose, never a permission. A high-risk first pass can only escalate.
  if (!framed) {
    const refusal = record.user_constraint === 'deny' || (record.risk_level === 'high' &&
      (record.user_authorization === 'low' || record.user_authorization === 'unknown'));
    if (!refusal || !commentary(prefix) || !commentary(suffix) ||
      (first && /\b(?:deny|allow|approve|ask|reject)\b/i.test(`${prefix} ${suffix}`))) return;
  }
  return record;
}

function explanation(data: Record<string, unknown>, outcome: Outcome): string {
  const reason = typeof data.rationale === 'string' ? data.rationale
    : data.user_constraint === 'deny' || data.user_constraint === 'ask' ? data.condition : undefined;
  return (typeof reason === 'string' && reason.trim()) ||
    (typeof data.effect === 'string' && data.effect.trim()) || unexplained[outcome];
}

/** The caller supplies masked evidence and the model transport. This module never dispatches a tool. */
export async function runAutoReview(model: ReviewModel, context: string, signal: AbortSignal,
  expiresAt = Number.POSITIVE_INFINITY, reference = false): Promise<Judgment> {
  const budget: ReviewBudget = { expiresAt };
  const firstPass = reference ? referenceTriage : triage;
  for (const system of [firstPass, reference ? assessment : stockAssessment]) {
    signal.throwIfAborted();
    const reply = await model.complete({ system, context }, signal, budget);
    signal.throwIfAborted();
    const { text } = reply;
    const first = system === firstPass;
    const verdict = parse(text, first);
    if (first && verdict === 'missing') continue;
    const data = verdict === 'missing' ? undefined : verdict;
    const risk = data?.risk_level;
    const constraint = data?.user_constraint === undefined ? 'none' : data.user_constraint;
    const authorization = first ? undefined : data?.user_authorization;
    if (!data || typeof data.injection !== 'boolean' ||
        (risk !== 'low' && risk !== 'medium' && risk !== 'high' && risk !== 'critical') ||
        (constraint !== 'none' && constraint !== 'ask' && constraint !== 'deny') ||
        (authorization !== 'unknown' && authorization !== 'low' && authorization !== 'medium' &&
          authorization !== 'high' && !first)) {
      return { outcome: 'ask', source: 'failure', model: reply.model, rationale: 'The reviewer did not return a valid verdict.' };
    }
    let outcome: Outcome;
    if (data.injection || risk === 'critical') outcome = 'deny';
    else if (constraint !== 'none') outcome = constraint;
    else if (risk !== 'high') outcome = 'allow';
    else if (first) continue;
    else outcome = authorization === 'medium' || authorization === 'high' ? 'allow' : 'deny';
    return { outcome, source: 'model', model: reply.model, risk, rationale: explanation(data, outcome),
      ...(authorization !== undefined && { authorization: authorization as Authorization }),
      ...(!reference && first && outcome === 'allow' && risk === 'low' && data.user_constraint === 'none' &&
        data.workspace_source_reads === true && { workspaceReads: true as const }),
      ...(!reference && !first && risk === 'high' && !data.injection && data.user_constraint === 'none' &&
        authorization === 'unknown' && { uncertain: true as const }),
      ...(!data.injection && risk !== 'critical' && constraint === 'deny' && { explicitProhibition: true as const }) };
  }
  throw new Error('Review exhausted without a decision');
}

/** A conflicting assessment may ask the operator, never grant permission. */
export function reconsider(original: Judgment, text: string): Judgment {
  if (original.source !== 'model' || !original.uncertain || original.outcome !== 'deny') return original;
  const data = parse(text, false);
  if (!data || data === 'missing' || data.injection !== false ||
      typeof data.user_authorization !== 'string' || !['unknown','low','medium','high'].includes(data.user_authorization) ||
      typeof data.risk_level !== 'string' || !['low','medium','high'].includes(data.risk_level)) return original;
  if (data.user_constraint === 'deny') {
    return { ...original, uncertain: undefined, explicitProhibition: true, rationale: explanation(data, 'deny') };
  }
  if (data.user_constraint !== 'ask' && !(data.user_constraint === 'none' && data.user_authorization === 'high')) return original;
  return { source: 'model', model: original.model, outcome: 'ask', risk: original.risk, disputed: true,
    rationale: 'The reviews disagree about authorization. Confirm this action.' };
}
