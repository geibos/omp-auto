import { randomUUID } from 'node:crypto';
import type { AssistantMessage, Effort, UserMessage } from '@oh-my-pi/pi-ai';
import type { ExtensionContext } from '@oh-my-pi/pi-coding-agent';
import { InvalidReviewReply, ReviewChain, ReviewOverflow } from './review-chain.ts';
import { defaultLimits, maximumLimits, type ReviewLimits } from './stock-context.ts';

type Model = NonNullable<ExtensionContext['model']>;
const invalid = new Error('Invalid operator review configuration');

// OMP accepts both nested and quoted dotted keys in the operator file.
function setting(config: unknown, path: string): unknown {
  if (!config || typeof config !== 'object' || Array.isArray(config)) throw invalid;
  const values = config as Record<string, unknown>;
  for (let dot = path.indexOf('.'); dot !== -1; dot = path.indexOf('.', dot + 1)) {
    const key = path.slice(0, dot);
    if (!Object.hasOwn(values, key)) continue;
    const nested = setting(values[key], path.slice(dot + 1));
    if (nested !== undefined) return nested;
  }
  return Object.hasOwn(values, path) ? values[path] : undefined;
}

function flag(config: unknown, key: string): boolean {
  const value = setting(config, key);
  if (value !== undefined && typeof value !== 'boolean') throw invalid;
  return value === true;
}

function resolve(ctx: ExtensionContext, selector: unknown, restricted: boolean) {
  if (typeof selector !== 'string' || !/^[\w.-]+\/[\w@.+:-]+(?:\/[\w@.+:-]+)*$/.test(selector)) throw invalid;
  const slash = selector.indexOf('/');
  const provider = selector.slice(0, slash);
  if (restricted && provider !== ctx.models.current()?.provider) return;
  let id = selector.slice(slash + 1);
  // Preserve literal model tags (including :max) before interpreting an effort suffix.
  const registry = ctx.modelRegistry;
  let model = registry.find(provider, id);
  let reasoning: Effort | undefined;
  if (!model) {
    const suffix = /:(auto|off|minimal|low|medium|high|xhigh|max)$/.exec(id);
    if (!suffix) return;
    id = id.slice(0, -suffix[0].length);
    if (suffix[1] !== 'off' && suffix[1] !== 'auto') reasoning = suffix[1] as Effort;
    model = registry.find(provider, id);
  }
  if (!model || model.provider !== provider || model.id !== id || !registry.hasConfiguredAuth(model)) return;
  // An extra request body can replace the model, messages or tool policy.
  if ([model.compat, model.compatConfig].some(compat => compat && 'extraBody' in compat &&
      compat.extraBody && Object.keys(compat.extraBody).length > 0)) return;
  return { model, reasoning, disableReasoning: selector.endsWith(':off') };
}

export function stockMode(config: unknown): 'auto' | 'shadow' | undefined {
  const mode = setting(config, 'ompAuto.mode');
  if (mode === 'auto' || mode === 'shadow' || mode === undefined) return mode;
  throw invalid;
}

export const maxReviewMs = 25_000;

/** A partial or ambiguous completion may contain a veto. Never ask another model to replace it. */
export function reviewText(result: AssistantMessage, model: Pick<Model, 'provider' | 'id'>): string {
  if (result.stopReason === 'error' && result.errorRequiresCompaction) throw new ReviewOverflow();
  if ((result.stopReason === 'error' || result.stopReason === 'aborted') && !result.content.length) {
    throw new Error('Reviewer unavailable');
  }
  if (result.provider !== model.provider || result.model !== model.id || result.stopReason !== 'stop' ||
      result.stopDetails != null || (result.upstreamModel && result.upstreamModel !== model.id)) throw new InvalidReviewReply();
  let text: string | undefined;
  for (const part of result.content) {
    if (part.type === 'thinking' || part.type === 'redactedThinking') continue;
    if (part.type !== 'text' || text !== undefined) throw new InvalidReviewReply();
    text = part.text;
  }
  if (!text?.trim()) throw new InvalidReviewReply();
  return text;
}

// Separate reusable evidence from the changing action only on responses transports.
function messages(context: string, split: boolean): UserMessage[] {
  const at = split ? context.indexOf('\nPlanned action JSON:\n') : -1;
  const timestamp = Date.now();
  if (at < 0) return [{role:'user', content:context, timestamp}];
  return [{role:'user', content:context.slice(0,at+1), timestamp},
    {role:'user', content:context.slice(at+1), timestamp}];
}

function reviewLimits(config: unknown, routes: Map<string, { model: Model }>): ReviewLimits {
  // One decision, one transcript: a smaller fallback must see the same restrictions.
  let window = 100_000;
  let unknown = !routes.size;
  for (const { model } of routes.values()) {
    if (model.contextWindow == null || !Number.isSafeInteger(model.contextWindow) || model.contextWindow <= 0) unknown = true;
    else window = Math.min(window, model.contextWindow);
  }
  function limit(key: keyof ReviewLimits): number {
    const value = setting(config, `ompAuto.context.${key}`);
    const n = value === undefined ? defaultLimits[key] : value;
    if (typeof n !== 'number' || !Number.isSafeInteger(n) || n <= 0 || n > maximumLimits[key]) throw invalid;
    return Math.floor((unknown ? Math.min(n, defaultLimits[key]) : n) * window / 100_000);
  }
  return { userChars: limit('userChars'), actionChars: limit('actionChars'), evidenceChars: limit('evidenceChars') };
}

export function createStockChain(ctx: ExtensionContext, config: unknown) {
  const retention = setting(config,'providers.cacheRetention');
  if (retention !== undefined && retention !== 'auto' && retention !== 'short' && retention !== 'long' && retention !== 'none') throw invalid;
  const cacheRetention = retention === 'auto' ? undefined : retention;
  const cacheEnabled = (cacheRetention ?? process.env.PI_CACHE_RETENTION) !== 'none';
  const usage = { metered: 0, cacheRead: 0 };
  const timeout = setting(config, 'autoReview.timeoutMs');
  if (timeout !== undefined && (typeof timeout !== 'number' || !Number.isSafeInteger(timeout) || timeout <= 0)) throw invalid;
  const append = flag(config, 'autoReview.appendDefaultModel');
  const offline = flag(config, 'models.offline') || flag(config, 'models.noJudge');
  const fallbacks = setting(config, 'retry.fallbackChains.autoReview');
  if (fallbacks !== undefined && !Array.isArray(fallbacks)) throw invalid;
  const routes = new Map<string, { model: Model; reasoning?: Effort; disableReasoning: boolean; promptCacheKey?: string }>();
  const add = (selector: unknown) => {
    if (selector === '@default') selector = setting(config, 'modelRoles.default');
    if (selector === undefined) return;
    const route = resolve(ctx, selector, offline);
    if (!route) return;
    const name = `${route.model.provider}/${route.model.id}`;
    if (!routes.has(name)) routes.set(name, { ...route, promptCacheKey: cacheEnabled ? randomUUID() : undefined });
  };
  const primary = setting(config, 'modelRoles.autoReview');
  add(primary === undefined ? setting(config, 'modelRoles.tiny') : primary);
  if (fallbacks !== undefined) {
    for (const selector of fallbacks) add(selector);
  } else if (primary !== undefined) {
    add(setting(config, 'modelRoles.tiny'));
  }
  if (append && fallbacks?.length !== 0) add('@default');

  const chain = new ReviewChain([...routes.keys()], async (name, request, signal) => {
    const { model, reasoning, disableReasoning, promptCacheKey } = routes.get(name)!;
    // Only the OMP Bun runtime provides this module; local-only Node users never load it.
    const { completeSimple } = await import('@oh-my-pi/pi-ai');
    signal.throwIfAborted();
    // Use one credential, not a rotating resolver: ReviewChain owns retries and deadlines.
    const apiKey = await ctx.modelRegistry.getApiKey(model, undefined, { signal });
    signal.throwIfAborted();
    if (!apiKey || (offline && ctx.models.current()?.provider !== model.provider)) throw new Error('Reviewer unavailable');
    let sent = false;
    const result = await completeSimple(model, {
      systemPrompt: [request.system],
      messages: messages(request.context, cacheEnabled && (model.api === 'openai-codex-responses' || model.api === 'openai-responses')),
    }, {
      apiKey, signal, toolChoice: 'none', reasoning, disableReasoning, maxTokens: 2048,
      maxHttpAttempts: 1, codexSseMaxAttempts: 1, acceptEmptyResponse: true, loopGuard: { enabled: false },
      oneOff: true, storeResponses: false, statefulResponses: false,
      cacheRetention, promptCacheKey,
      preferWebsockets: false,
      fetch: async (url, init) => {
        signal.throwIfAborted();
        if (sent) throw new Error('Reviewer retry disabled');
        sent = true;
        return fetch(url, { ...init, redirect: 'error' });
      },
    });
    signal.throwIfAborted();
    if (result.usage && (result.usage.input || result.usage.output || result.usage.cacheRead)) {
      usage.metered++;
      usage.cacheRead += result.usage.cacheRead ?? 0;
    }
    return reviewText(result, model);
  });
  return { chain, timeoutMs: Math.min(timeout ?? 15000, maxReviewMs), usage, limits: reviewLimits(config, routes) };
}
