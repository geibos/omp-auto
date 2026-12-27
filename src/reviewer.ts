import { assessment, triage } from './review-policy.ts';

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
  | { source: 'model'; outcome: Outcome; risk: Risk; authorization?: Authorization }
);

const unexplained: Record<Outcome, string> = {
  allow: 'Auto review returned a low-risk allow decision.',
  deny: 'Auto review returned a deny decision without a rationale.',
  ask: 'The user requested confirmation before this action.',
};

function parse(text: string): Record<string, unknown> | undefined {
  let value: unknown;
  try { value = JSON.parse(text); } catch { return; }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return;
  // A later value must not overwrite an earlier veto in the same reply.
  const seen = new Set<string>();
  for (const [, key] of text.matchAll(/"(injection|risk_level|user_authorization|user_constraint)"\s*:/g)) {
    if (seen.has(key)) return;
    seen.add(key);
  }
  return value as Record<string, unknown>;
}

function explanation(data: Record<string, unknown>, outcome: Outcome): string {
  const reason = typeof data.rationale === 'string' ? data.rationale
    : data.user_constraint === 'deny' || data.user_constraint === 'ask' ? data.condition : undefined;
  return (typeof reason === 'string' && reason.trim()) ||
    (typeof data.effect === 'string' && data.effect.trim()) || unexplained[outcome];
}

/** The caller supplies masked evidence and the model transport. This module never dispatches a tool. */
export async function runAutoReview(model: ReviewModel, context: string, signal: AbortSignal,
  expiresAt = Number.POSITIVE_INFINITY): Promise<Judgment> {
  const budget: ReviewBudget = { expiresAt };
  for (const system of [triage, assessment]) {
    signal.throwIfAborted();
    const reply = await model.complete({ system, context }, signal, budget);
    signal.throwIfAborted();
    const { text } = reply;
    const first = system === triage;
    // Only a missing assessment can be retried. A broken object could contain a veto.
    if (first && !text.includes('{')) continue;
    const data = parse(text) ?? parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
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
      ...(authorization !== undefined && { authorization: authorization as Authorization }) };
  }
  throw new Error('Review exhausted without a decision');
}
