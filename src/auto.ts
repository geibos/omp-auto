import type { ExtensionAPI, ExtensionContext, FinalToolCallEvent } from '@oh-my-pi/pi-coding-agent';
import { critical, editTargets } from './critical.ts';
import { decision, operatorRules, Refusals } from './rules.ts';
import { Intent } from './intent.ts';
import { language } from './language.ts';
import { ReviewChain } from './review-chain.ts';
import { createStockChain, stockMode } from './stock-model.ts';
import { StockReview } from './stock-review.ts';
import { Outcomes } from './outcomes.ts';
import { Delegations } from './delegation.ts';
import { Handoffs } from './handoffs.ts';
import { formFields } from './forms.ts';
import manifest from '../package.json' with { type: 'json' };
import { Continuity } from './continuity.ts';
import type { Judgment } from './reviewer.ts';

type CheckInput = {
  toolName: string; toolCallId: string; parentToolCallId?: string; input: object;
  approvalMode?: string; humanApproved?: boolean; masked?: boolean;
};
type ShadowOutcome = 'allow' | 'ask' | 'deny' | 'timeout' | 'failure' | 'cancelled' | 'busy';
export type ApprovalReviewer = (request: {
  context: string;
  routes: readonly string[];
  signal: AbortSignal;
  expiresAt: number;
  complete(route: string, system: string, signal: AbortSignal): Promise<string>;
}) => Promise<Judgment | { source: 'failure' | 'timeout'; outcome: 'ask'; rationale: string; model?: string }>;
interface CompatibleHost {
  supportsFinalToolCall: true;
  supportsAutoReview?: true;
  registerApprovalReviewer?(handler: ApprovalReviewer): void;
  on(event: 'tool_call_final', handler: (input: CheckInput, ctx: ExtensionContext) => Promise<{ block: boolean; reason: string } | undefined>): void;
  on(event: 'tool_shadow', handler: (result: { decision: ShadowOutcome; durationMs: number }) => void): void;
}

// Keep terminal controls, bidi overrides and multiline payloads out of the prompt layout.
function display(value: unknown): string {
  return JSON.stringify(value).replace(/[\u007f-\u009f\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]/gu,
    ch => `\\u${ch.charCodeAt(0).toString(16).padStart(4, '0')}`);
}

function describe(tool: string, input: Record<string, unknown>): string {
  if (tool === 'bash') return display({ command: input.command, cwd: input.cwd });
  if (tool === 'eval') return display({ language: input.language, code: input.code });
  const { path, paths, target, name, id, resource, namespace, project, environment, action, operation, host, context } = input;
  const stdin = typeof path === 'string' && path.startsWith('proc://') ? input.content : undefined;
  const edits = tool === 'edit' || tool === 'apply_patch' ? [...editTargets(input)] : undefined;
  return display({ path, paths, target, name, id, resource, namespace, project, environment, action, operation, host,
    context, stdin, edits, replicas: input.replicas, issue: input.issue_key, page: input.page_id,
    query: input.query ?? input.sql, command: input.command });
}

// A host without the final hook can only enforce local checks before rewrites.
export default function auto(omp: ExtensionAPI): void {
  const { text: t, reason: translate } = language(process.env);
  const once = t('Allow once', 'Разрешить один раз');
  let rule: ReturnType<typeof operatorRules>;
  const contextMode = process.env.OMP_AUTO_CONTEXT ?? 'shadow';
  const host = 'supportsFinalToolCall' in omp && omp.supportsFinalToolCall === true
    ? omp as unknown as CompatibleHost : undefined;
  // Only operator settings may opt in to sending context. Project dotenv can populate process.env.
  let selected: 'auto' | 'shadow' | undefined;
  let invalidMode = false;
  if (host && !host.supportsAutoReview) {
    try {
      const config = omp.pi?.settings?.grantAuthority?.().getGlobalSettings();
      if (config) selected = stockMode(config);
    } catch { invalidMode = true; }
  }
  const stock = selected !== undefined;
  const semantic = selected === 'auto' || contextMode === 'auto';
  const shadow = selected === 'shadow' || process.env.OMP_AUTO_SHADOW_MODEL === '1';
  if (invalidMode || ((semantic || shadow) && ((!host?.supportsAutoReview && !stock) || (semantic && shadow)))) {
    const reason = t('Select one review mode in personal settings (ompAuto.mode: auto or shadow) on a supported OMP.',
      'Выберите один режим в личных настройках совместимого OMP (ompAuto.mode: auto или shadow).');
    omp.on('session_start', (_, ctx) => { ctx.ui.notify(`omp-auto: ${reason}`, 'error'); });
    omp.on('tool_call', () => ({ block: true, reason: `omp-auto: ${reason}` }));
    return;
  }
  try {
    if (!semantic && contextMode !== 'shadow' && contextMode !== 'enforce') throw new Error('Invalid context mode');
    rule = operatorRules(process.env.OMP_AUTO_RULES);
  } catch {
    // Ordinary discovery can ignore a failed factory. Keep a visible blocking handler instead.
    omp.on('session_start', (_, ctx) => {
      ctx.ui.notify(t('omp-auto: calls blocked; check OMP_AUTO_RULES and OMP_AUTO_CONTEXT', 'omp-auto: проверь OMP_AUTO_RULES и OMP_AUTO_CONTEXT, вызовы заблокированы'), 'error');
    });
    omp.on('tool_call', () => ({ block: true, reason: t('omp-auto: invalid OMP_AUTO_RULES or OMP_AUTO_CONTEXT', 'omp-auto: ошибка OMP_AUTO_RULES или OMP_AUTO_CONTEXT') }));
    return;
  }
  // The host selects the reviewer and owns the final decision. Count completed policy calls only.
  let lifetime = new AbortController();
  let policyReviews = 0;
  host?.registerApprovalReviewer?.(async ({ context, routes, signal, expiresAt, complete }) => {
    const active = AbortSignal.any([signal, lifetime.signal]);
    const chain = new ReviewChain(routes, (route, request, attempt) => complete(route, request.system, attempt), 'reference');
    const result = await chain.review(context, active, expiresAt);
    active.throwIfAborted();
    policyReviews++;
    return result;
  });
  const restriction = rule;
  let reviewer: StockReview | undefined;
  let direct = false;
  let turn: 'idle' | 'active' | 'superseded' = 'idle';
  const intent = new Intent();
  const tasks = new Delegations();
  const handoffs = new Handoffs(note => omp.appendEntry?.('omp-auto:handoff', note));
  const refusals = new Refusals();
  const enforce = contextMode === 'enforce';
  const reviewingNow = (ctx: ExtensionContext) => stock ? semantic : host?.supportsAutoReview === true &&
    (ctx.getApprovalMode?.() as string | undefined) === 'auto-review';
  const mode = (ctx: ExtensionContext) => stock && semantic
    ? `auto · ${ctx.getApprovalMode()}${reviewer?.stats.chain.length ? '' : t(' · manual', ' · вручную')}`
    : reviewingNow(ctx) ? 'auto · /auto-review status' : enforce ? 'critical + context' : 'critical only';
  const reviews = new Map<string, number>();
  const outcomes = host ? new Outcomes() : undefined;
  const recordDenial = (ctx: ExtensionContext) => {
    if (!refusals.deny()) return;
    const escalation = t('Repeated denials: stop retrying and ask the operator for clarification', 'Повторные запреты: останови попытки и запроси уточнение у оператора');
    if (ctx.hasUI) ctx.ui.notify(`omp-auto: ${escalation}`, 'warning');
    return escalation;
  };
  if (stock && semantic) {
    omp.on('tool_approval_requested', async (event, ctx) => {
      if (event.sessionId !== ctx.sessionManager.getSessionId() || ctx.agent.kind !== 'main' || !ctx.hasUI) return;
      if (!event.answerable || event.source !== 'mode' || event.safetyChecks) return handoffs.record('broker', 'host');
      if (event.masked !== false) return handoffs.record('broker', 'masked');
      if (!direct || !reviewer) return handoffs.record('broker', 'no-request');
      if (ctx.hasPendingMessages() || event.signal?.aborted) return handoffs.record('broker', 'stale');
      const name = event.toolName;
      const risk = critical(name, (event.input ?? {}) as Record<string, unknown>);
      const local = decision(restriction(name), intent.predict(name, risk), risk);
      const denied = local?.denied
        ? ctx.resolveToolApproval(event.approvalId, 'deny', { reason: translate(local.reason) })
        : await reviewer.request(event, ctx, !!local);
      if (denied) {
        brokerDenials++;
        recordDenial(ctx);
      }
    });
    omp.on('tool_execution_end', event => { reviewer?.finish(event.toolCallId); });
  }
  if (host) omp.on('tool_approval_resolved', (event, ctx) => {
    if (event.sessionId !== ctx.sessionManager.getSessionId()) return;
    reviewer?.resolved(event, ctx);
    outcomes?.resolved(event, ctx);
    const { review } = event as typeof event & { review?: { decision: string; via: string } };
    if (!review) return;
    const key = `${review.decision}/${review.via}`;
    reviews.set(key, (reviews.get(key) ?? 0) + 1);
  });
  const estimates = new Map<ShadowOutcome, number>();
  if (shadow) host?.on('tool_shadow', event => {
    estimates.set(event.decision, (estimates.get(event.decision) ?? 0) + 1);
  });
  let predictedAsk = 0, predictedDeny = 0;
  let pending: AbortController | undefined;
  let passed = 0, approved = 0, stopped = 0;
  const tools = new Map<string, { calls: number; prompts: number }>();
  const reasons = new Map<string, number>();
  let silentStops = 0;
  let brokerDenials = 0;
  let supersededCalls = 0;
  const reset = (event: { type?: string; reason?: string }, ctx: ExtensionContext) => {
    tasks.close();
    reviewer?.invalidate();
    reviewer = undefined;
    direct = false;
    turn = 'idle';
    if (stock && event.type !== 'session_shutdown') {
      try {
        const authority = omp.pi.settings.grantAuthority();
        const config = authority.getGlobalSettings();
        if (stockMode(config) === selected) {
          reviewer = new StockReview(createStockChain(ctx, config), omp, handoffs);
          const dir = authority.getAgentDir?.();
          if (semantic && ctx.agent.kind === 'main' && dir) {
            reviewer.attach(new Continuity(dir), ctx, event.type === 'session_start' || event.reason === 'resume');
          }
        }
      } catch {
        ctx.ui.notify(t('omp-auto: reviewer configuration unavailable', 'omp-auto: настройки рецензента недоступны'), 'warning');
      }
    }
    lifetime.abort(new Error('Review session changed'));
    lifetime = new AbortController();
    policyReviews = 0;
    pending?.abort();
    pending = undefined;
    passed = approved = stopped = silentStops = brokerDenials = supersededCalls = 0;
    tools.clear();
    reasons.clear();
    estimates.clear();
    reviews.clear();
    outcomes?.reset();
    handoffs.reset();
    intent.reset();
    refusals.reset();
    predictedAsk = predictedDeny = 0;
  };
  const status = (ctx: ExtensionContext) => {
    if (ctx.hasUI && ctx.agent.kind === 'main') ctx.ui.setStatus('omp-auto', `omp-auto · ${mode(ctx)}`);
  };
  omp.on('session_start', (event, ctx) => {
    reset(event, ctx);
    status(ctx);
    // Positional CLI prompts bypass `input`. Only consider an exact delivered match.
    const last = process.argv.at(-1);
    if (ctx.agent.kind === 'main' && (ctx.mode === 'tui' || ctx.mode === 'print') && last && !last.startsWith('-')) {
      intent.submit(last, 'interactive');
    }
  });
  omp.on('session_switch', (event, ctx) => { reset(event, ctx); status(ctx); });
  omp.on('session_clear', reset);
  omp.on('session_branch', reset);
  omp.on('session_tree', reset);
  omp.on('session_shutdown', reset);
  omp.on('session_compact', () => { tasks.close(); pending?.abort(); reviewer?.invalidate(); });
  if (outcomes) {
    omp.on('tool_result', (event, ctx) => {
      outcomes.result(event, ctx);
      if (event.toolName === 'ask' && ctx.agent.kind === 'main') reviewer?.finishForm(event);
    });
    omp.on('agent_end', (event, ctx) => {
      reviewer?.checkpoint(ctx);
      if (event.willContinue) return;
      tasks.close();
      outcomes.end();
      direct = false;
      turn = 'idle';
      if (semantic) reviewer?.invalidate();
    });
  }
  omp.on('input', (event, ctx) => {
    if (ctx.agent.kind !== 'main' || event.source === 'extension' || /^\/omp-auto(?:\s|$)/.test(event.text.trimStart())) return;
    tasks.close();
    pending?.abort();
    reviewer?.invalidate();
    if (turn === 'active') turn = 'superseded';
    direct = false;
    intent.submit(event.text, event.source);
  });
  omp.on('message_start', ({ message }, ctx) => {
    if (message.role !== 'user' || ctx.agent.kind !== 'main') return;
    tasks.close();
    pending?.abort();
    refusals.progress();
    const content = message.content;
    reviewer?.invalidate();
    const text = typeof content === 'string' ? content : content.find(part => part.type === 'text')?.text;
    const matched = !!text && !message.synthetic && !message.parentIrc && intent.deliver(text);
    direct = matched && message.attribution === 'user' && (typeof content === 'string' ||
      content.filter(part => part.type === 'text').length === 1 && content.every(part => part.type === 'text' || part.type === 'image'));
    if (turn !== 'superseded' || matched && message.attribution === 'user') turn = 'active';
    if (direct && text) reviewer?.delivered(message.timestamp, text);
  });
  omp.registerCommand('omp-auto', {
    description: t('Show mode and local decision counts', 'Показать режим и статистику локальной проверки'),
    handler: async (_, ctx) => {
      let calls = 0, prompts = 0;
      const lines: string[] = [];
      for (const [name, counts] of tools) {
        calls += counts.calls;
        prompts += counts.prompts;
        lines.push(`${name}: ${counts.prompts}/${counts.calls}`);
      }
      const rate = calls ? `${(100 * prompts / calls).toFixed(1)}%` : t('no data', 'нет данных');
      if (host) lines.push(t('Final-input veto active', 'Контроль окончательного ввода включён'));
      if (host?.supportsAutoReview) lines.push(t('Extension policy reviews: ', 'Проверки политики расширения: ') + policyReviews);
      if (stock) {
        const stats = reviewer?.stats;
        lines.push(t('Stock review: ', 'Проверка OMP: ') + manifest.version);
        if (stats?.restored) lines.push(t('Restored constraints: ', 'Восстановлены ограничения: ') + stats.restored);
        const causes = handoffs.lines();
        if (causes.length) lines.push(t('Handoffs: ', 'Передано оператору: ') + causes[0], causes[1]);
        lines.push(t('Denied before final check: ', 'Отказы до финальной проверки: ') + brokerDenials);
        if (supersededCalls) lines.push(t('Cancelled on new input: ', 'Отменено при новом вводе: ') + supersededCalls);
        lines.push(t('Review chain: ', 'Цепочка проверки: ') + (stats?.chain.join(' → ') || t('unavailable', 'недоступна')));
        if (stats && reviewer) {
          const { userChars, actionChars, evidenceChars } = reviewer.limits;
          lines.push(t('Review limits (user/action/evidence): ', 'Лимиты проверки (поручение/действие/сведения): ') +
            `${userChars}/${actionChars}/${evidenceChars}`);
          lines.push(t('Extension policy reviews: ', 'Проверки политики расширения: ') + stats.reviews);
          lines.push(t('Repeated prohibitions: ', 'Повторные запреты: ') + stats.repeatedDenials);
          lines.push(t('Local bookkeeping: ', 'Служебные без модели: ') + stats.bookkeeping);
          lines.push(t('Local child reads: ', 'Локальные чтения подагентов: ') + stats.localReads +
            t(' · reused rows: ', ' · повторно использованных строк: ') + stats.contextHits);
          if (stats.metered) lines.push(t('Provider cache reads: ', 'Из кэша провайдера: ') +
            `${stats.cacheRead} tokens · ${stats.metered} ` + t('metered calls', 'учтённых вызовов'));
          lines.push(t('Rechecks: ', 'Перепроверки: ') + stats.rechecks +
            ` · disputed=${stats.disputes} failures=${stats.recheckFailures}`);
          lines.push(`allow=${stats.allowed} deny=${stats.denied} ask=${stats.escalated} ` +
            `failures=${stats.failures} switches=${stats.switches}` + (stats.lastFallback ? ` → ${stats.lastFallback}` : ''));
        }
      }
      if (outcomes) lines.push(...outcomes.lines(t));
      if (reviews.size) lines.push(t('Host decisions: ', 'Решения хоста: ') +
        Array.from(reviews, ([key, count]) => `${key}=${count}`).join(' '));
      if (shadow) lines.push(t('Model shadow: ', 'Теневые оценки модели: ') +
        Array.from(estimates, ([outcome, count]) => `${outcome}=${count}`).join(' '));
      if (reasons.size) lines.push(t('Prompt reasons:', 'Причины запросов:'));
      for (const [reason, count] of reasons) lines.push(`${reason}: ${count}`);
      ctx.ui.notify([
        `omp-auto: ${mode(ctx)} · ${t('passed', 'без вопроса')}: ${passed} · ${t('approved', 'согласовано')}: ${approved} · ${t('blocked', 'остановлено')}: ${stopped}`,
        `${t('Extension prompts', 'Запросы расширения')}: ${prompts}/${calls} (${rate})`,
        `${t('Blocked without prompting', 'Без диалога остановлено')}: ${silentStops}`,
        `${t('Context', 'Контекст')} (${enforce || reviewingNow(ctx) ? 'enforce' : 'shadow'}): deny=${predictedDeny} ask=${predictedAsk}`,
        t('Task restrictions cover file deletion and direct file tools in the main session.', 'Ограничения поручения: удаление файлов и прямые файловые инструменты основной сессии.'),
        ...lines,
        t('A decision is not proof of execution. OMP policy still applies.', 'Решение не доказывает исполнение. Штатная политика OMP действует отдельно.'),
      ].join('\n'), 'info');
    },
  });
  const check = async (event: CheckInput, ctx: ExtensionContext) => {
    const reviewing = stock ? semantic : event.approvalMode === 'auto-review';
    // Input invalidates the broker ticket before the replacement message reaches message_start.
    if (stock && semantic && turn === 'superseded' && ctx.agent.kind === 'main') {
      supersededCalls++;
      const reason = t('New input arrived. Recheck this action against the next request.',
        'Поступило новое сообщение. Сверь действие с новым поручением.');
      if (ctx.hasUI) ctx.ui.notify(`omp-auto: ${reason}`, 'warning');
      return { block: true, reason: `omp-auto: ${reason}` };
    }
    const { toolName, toolCallId, parentToolCallId } = event;
    const input = event.input as Readonly<Record<string, unknown>>;
    const policy = restriction(toolName);
    const risk = critical(toolName, input);
    const predicted = ctx.agent.kind === 'main' ? intent.predict(toolName, risk) : undefined;
    if (predicted === 'deny') predictedDeny++;
    if (predicted === 'ask') predictedAsk++;
    const local = decision(policy, enforce || reviewing ? predicted : undefined, risk);
    let result = local;
    if (stock && !local?.denied) {
      const final = event as FinalToolCallEvent;
      if (semantic) {
        if (local && direct && ctx.agent.kind === 'main' && reviewer?.confirmed(final, ctx)) result = undefined;
        const review = ctx.agent.kind === 'sub' ? await Delegations.check(ctx, final, omp)
          : reviewer && direct ? await reviewer.final(final, ctx)
          : { denied: false, reason: t('No verified user request or reviewer', 'Нет проверенного поручения или рецензента') };
        if (review && (!result || review.denied)) result = review;
      } else if (reviewer && direct) {
        const session = lifetime.signal;
        reviewer.observe(final, ctx, outcome => {
          if (!session.aborted) estimates.set(outcome, (estimates.get(outcome) ?? 0) + 1);
        });
      }
    }
    const name = toolName.startsWith('mcp__') ? 'mcp'
      : /^(bash|eval|write|edit|ast_edit|apply_patch|read|task)$/.test(toolName) ? toolName : 'other';
    let counts = tools.get(name);
    if (!counts) {
      counts = { calls: 0, prompts: 0 };
      tools.set(name, counts);
    }
    counts.calls++;
    if (!result) {
      refusals.progress();
      passed++;
      return;
    }
    const { denied } = result;
    const reason = result === local ? translate(result.reason) : result.reason;
    const block = (why: string) => {
      stopped++;
      return { block: true, reason: `omp-auto: ${reason}. ${why}. ${t('Do not retry through another route.', 'Не повторяй действие обходным путём.')}` };
    };
    if (denied) {
      silentStops++;
      const escalation = recordDenial(ctx);
      if (escalation) return block(escalation);
      if (ctx.hasUI) ctx.ui.notify(`omp-auto: ${reason}. ${t('Call blocked.', 'Вызов остановлен.')}`, 'warning');
      return block(t('Preserve the original data. Continue the permitted work or describe the proposed changes', 'Сохрани исходные данные. Продолжи разрешённую часть задачи или покажи предложенные изменения текстом'));
    }
    if (host && event.humanApproved === true) {
      refusals.progress();
      approved++;
      return;
    }
    if (!ctx.hasUI || ctx.agent.kind !== 'main') {
      silentStops++;
      return block(t('Approval required in the main session', 'Требуется подтверждение в основной сессии'));
    }
    if (pending) {
      silentStops++;
      const busy = t('Another decision is pending', 'Уже ожидается другое решение');
      ctx.ui.notify(`omp-auto: ${reason}. ${busy}.`, 'warning');
      return block(busy);
    }
    const session = ctx.sessionManager.getSessionId();
    const initial = JSON.stringify(input);
    const agent = ctx.agent.id;
    const alreadyQueued = ctx.hasPendingMessages();
    const cwd = ctx.cwd;
    const controller = pending = new AbortController();
    try {
      const title = `omp-auto: ${reason} · ${display(toolName)}`;
      const details = describe(toolName, input);
      const full = `${title}\n${display(cwd)}\n${details}`;
      const options = { signal: controller.signal, approval: true, toolCallId, parentToolCallId };
      counts.prompts++;
      const category = result === local ? reason : t('Model review', 'Проверка моделью');
      if (stock && semantic) {
        if (result === local) handoffs.record('final', 'policy');
        else if (!reviewer || !direct) handoffs.record('final', 'no-request');
      }
      reasons.set(category, (reasons.get(category) ?? 0) + 1);
      const consent = ctx.ui.approve
        ? await ctx.ui.approve({ full, compact: `${title}\n${details}` }, options) === 'once'
        : await ctx.ui.select(full, [t('Deny', 'Отказать'), once], options) === once;
      if (pending !== controller) return { block: true, reason: t('omp-auto: session changed', 'omp-auto: сессия сменилась') };
      if (controller.signal.aborted || session !== ctx.sessionManager.getSessionId() || ctx.cwd !== cwd ||
          (!alreadyQueued && ctx.hasPendingMessages()) || ctx.agent.kind !== 'main' || ctx.agent.id !== agent ||
          event.toolName !== toolName || event.toolCallId !== toolCallId || parentToolCallId !== event.parentToolCallId ||
          JSON.stringify(event.input) !== initial) {
        return block(t('Request expired or cancelled', 'Запрос устарел или отменён'));
      }
      if (!consent) return block(t('Operator did not approve', 'Нет согласия оператора'));
      refusals.progress();
      approved++;
    } finally {
      if (pending === controller) pending = undefined;
    }
  };
  if (host) host.on('tool_call_final', async (event, ctx) => {
    const veto = await check(event, ctx);
    if (!veto) {
      outcomes?.permitted(event, ctx);
      if (stock && semantic && direct && reviewer && ctx.agent.kind === 'main' && !event.masked) {
        if (event.toolName === 'task') tasks.open(ctx, event.toolCallId, reviewer, intent);
        if (event.toolName === 'ask' && omp.getAllTools().some(tool => tool.name === 'ask' && tool.sourceInfo?.source === 'builtin' &&
            tool.sourceInfo.path === '<builtin:ask>')) {
          reviewer.startForm(event.toolCallId, formFields('html' in event.input ? event.input.html : undefined));
        }
      }
    }
    return veto;
  });
  else omp.on('tool_call', check);
}
