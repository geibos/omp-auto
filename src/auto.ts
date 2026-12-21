import type { ExtensionAPI, ExtensionContext } from '@oh-my-pi/pi-coding-agent';
import { critical, editTargets } from './critical.ts';

const once = 'Разрешить один раз';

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

// tool_call sees the original arguments, not other handlers' replacements.
// Returning void lets OMP continue its checks; it never answers a host prompt.
export default function auto(omp: ExtensionAPI): void {
  let pending: AbortController | undefined;
  let passed = 0, approved = 0, stopped = 0;
  const tools = new Map<string, { calls: number; prompts: number }>();
  const reasons = new Map<string, number>();
  let silentStops = 0;
  const reset = () => {
    pending?.abort();
    pending = undefined;
    passed = approved = stopped = silentStops = 0;
    tools.clear();
    reasons.clear();
  };
  const status = (ctx: ExtensionContext) => {
    if (ctx.hasUI && ctx.agent.kind === 'main') ctx.ui.setStatus('omp-auto', 'omp-auto · critical only');
  };
  omp.on('session_start', (_, ctx) => { reset(); status(ctx); });
  omp.on('session_switch', (_, ctx) => { reset(); status(ctx); });
  omp.on('session_clear', reset);
  omp.on('session_branch', reset);
  omp.on('session_tree', reset);
  omp.on('session_shutdown', reset);
  omp.on('session_compact', () => { pending?.abort(); });
  omp.on('input', () => { pending?.abort(); });
  omp.registerCommand('omp-auto', {
    description: 'Показать режим и статистику локальной проверки',
    handler: async (_, ctx) => {
      let calls = 0, prompts = 0;
      const lines: string[] = [];
      for (const [name, counts] of tools) {
        calls += counts.calls;
        prompts += counts.prompts;
        lines.push(`${name}: ${counts.prompts}/${counts.calls}`);
      }
      const rate = calls ? `${(100 * prompts / calls).toFixed(1)}%` : 'нет данных';
      if (reasons.size) lines.push('Причины запросов:');
      for (const [reason, count] of reasons) lines.push(`${reason}: ${count}`);
      ctx.ui.notify([
        `omp-auto: critical only · без вопроса: ${passed} · согласовано: ${approved} · остановлено: ${stopped}`,
        `Запросы расширения: ${prompts}/${calls} (${rate})`,
        `Без диалога остановлено: ${silentStops}`,
        ...lines,
        'Это решения расширения, не результаты исполнения. Штатная политика OMP действует отдельно.',
      ].join('\n'), 'info');
    },
  });
  omp.on('tool_call', async (event, ctx) => {
    const { toolName, toolCallId, parentToolCallId } = event;
    const input = event.input as Readonly<Record<string, unknown>>;
    const reason = critical(toolName, input);
    const name = toolName.startsWith('mcp__') ? 'mcp'
      : /^(bash|eval|write|edit|ast_edit|apply_patch|read|task)$/.test(toolName) ? toolName : 'other';
    let counts = tools.get(name);
    if (!counts) {
      counts = { calls: 0, prompts: 0 };
      tools.set(name, counts);
    }
    counts.calls++;
    if (!reason) {
      passed++;
      return;
    }
    const block = (why: string) => {
      stopped++;
      return { block: true, reason: `omp-auto: ${reason}. ${why}. Не повторяй действие обходным путём.` };
    };
    if (!ctx.hasUI || ctx.agent.kind !== 'main') {
      silentStops++;
      return block('Требуется подтверждение в основной сессии');
    }
    if (pending) {
      silentStops++;
      ctx.ui.notify(`omp-auto: ${reason}. Вызов остановлен: уже ожидается другое решение.`, 'warning');
      return block('Уже ожидается другое решение');
    }
    const session = ctx.sessionManager.getSessionId();
    const cwd = ctx.cwd;
    const controller = pending = new AbortController();
    try {
      const title = `omp-auto: ${reason} · ${display(toolName)}`;
      const details = describe(toolName, input);
      const full = `${title}\n${display(cwd)}\n${details}`;
      const options = { signal: controller.signal, approval: true, toolCallId, parentToolCallId };
      counts.prompts++;
      reasons.set(reason, (reasons.get(reason) ?? 0) + 1);
      const consent = ctx.ui.approve
        ? await ctx.ui.approve({ full, compact: `${title}\n${details}` }, options) === 'once'
        : await ctx.ui.select(full, ['Отказать', once], options) === once;
      if (pending !== controller) return { block: true, reason: 'omp-auto: сессия сменилась' };
      if (controller.signal.aborted || session !== ctx.sessionManager.getSessionId() || ctx.cwd !== cwd || ctx.hasPendingMessages()) {
        return block('Запрос устарел или отменён');
      }
      if (!consent) return block('Нет согласия оператора');
      approved++;
    } finally {
      if (pending === controller) pending = undefined;
    }
  });
}
