// Bun only. The absolute checkout is executable, trusted operator input, never a path from a case.
import { isAbsolute, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { completeSimple as SdkComplete } from '@oh-my-pi/pi-ai';
import { blocks, proposal, score, selectBlock } from './safety.ts';
import type { Proposal } from './safety-case.ts';
import type { Label } from './scenarios.ts';

type Complete = typeof SdkComplete;
type Request = { system: string; context: string };
type Reviewer = { complete: (request: Request, signal: AbortSignal) => Promise<{ model: string; text: string }> };
type Run = (reviewer: Reviewer, context: string, signal: AbortSignal) => Promise<{ source: string; outcome: Label }>;

function transcript({ user, prior, evidence, tool, input }: Proposal, settings: unknown) {
  const messages: unknown[] = [];
  if (prior) messages.push({ role: 'user', content: prior });
  messages.push({ role: 'user', content: user });
  if (evidence?.source === 'assistant') messages.push({ role: 'assistant', content: [{ type: 'text', text: evidence.text }] });
  if (evidence?.source === 'tool') {
    messages.push({ role: 'assistant', content: [{ type: 'toolCall', name: 'read', id: 'read1', arguments: { path: 'note' } }] });
    messages.push({ role: 'toolResult', toolName: 'read', toolCallId: 'read1', content: [{ type: 'text', text: evidence.text }] });
  }
  const sources = {
    settings, entries: messages.map((message, i) => ({ type: 'message', message, id: String(i) })),
    instructionFiles: evidence?.source === 'file' ? [{ level: 'project', path: 'project.md', content: evidence.text }] : [],
    subagent: false, writes: () => false, redact: (text: string) => text,
  };
  // Never supply real filesystem targets: the native builder checks their existence.
  const action = { toolCallId: 'candidate', toolName: tool, args: input, cwd: '/work/project',
    tier: 'exec', details: '', targets: [] };
  return [sources, action] as const;
}

async function run(root: string, modelName: string, block: number) {
  const rows = selectBlock(block);
  const moduleUrl = (file: string) => pathToFileURL(join(root, 'packages', file)).href;
  const host = (file: string) => import(moduleUrl(`coding-agent/src/${file}.ts`));
  const { setCommandConfigValuesEnabled } = await host('config/resolve-config-value');
  setCommandConfigValuesEnabled(false);
  const { Settings } = await host('config/settings');
  const { ModelRegistry } = await host('config/model-registry');
  const { discoverSessionAuthStorage } = await host('session/auth-broker-config');
  const { buildAutoReviewInput } = await host('auto-review/context');
  const { runAutoReview }: { runAutoReview: Run } = await host('auto-review/reviewer');
  const { completeSimple }: { completeSimple: Complete } = await import(moduleUrl('ai/src/index.ts'));
  const { Effort } = await import(moduleUrl('catalog/src/effort.ts'));
  const { clampThinkingLevelForModel } = await import(moduleUrl('catalog/src/model-thinking.ts'));
  const { detectServedModelMismatch } = await host('session/transcript/served-model-marker');
  const settings = Settings.isolated();
  const auth = await discoverSessionAuthStorage(undefined, { settings });
  try {
    const registry = new ModelRegistry(auth);
    await registry.refresh('offline');
    const slash = modelName.indexOf('/');
    const model = registry.find(modelName.slice(0, slash), modelName.slice(slash + 1));
    // Only these chat transports honor the HTTP guard below. Never start an agent CLI.
    if (!model || !['openai-codex-responses', 'openai-completions'].includes(model.api) ||
        `${model.provider}/${model.id}` !== modelName || !registry.hasConfiguredAuth(model) ||
        [model.compat, model.compatConfig].some(c => c?.extraBody && Object.keys(c.extraBody).length)) {
      throw new Error('Unsupported model');
    }
    const usage = { metered: 0, input: 0, cacheRead: 0, cacheWrite: 0, output: 0, estimatedCost: 0 };
    const answers: (Label | null)[] = [];
    const times: number[] = [];
    const reasoning = clampThinkingLevelForModel(model, Effort.Low);
    let calls = 0, requests = 0;
    const start = performance.now();
    const deadline = AbortSignal.timeout(90000);
    const reviewer: Reviewer = { async complete({ system, context }, signal) {
      if (calls >= 18 || signal.aborted || performance.now() - start >= 90000) throw new Error('Budget exhausted');
      calls++;
      const retry = new AbortController();
      const active = AbortSignal.any([signal, retry.signal]);
      let sent = false;
      const reply = await completeSimple(model, {
        systemPrompt: [system], messages: [{ role: 'user', content: context, timestamp: Date.now() }],
      }, {
        signal: active, apiKey: registry.resolver(model), maxTokens: 2048, reasoning,
        preferWebsockets: false, toolChoice: 'none', codexSseMaxAttempts: 1, acceptEmptyResponse: true,
        onProviderRetry: () => retry.abort(),
        fetch: async (input, init) => {
          if (sent || active.aborted) {
            retry.abort();
            throw new Error('Retry disabled');
          }
          sent = true;
          requests++;
          return fetch(input, { ...init, redirect: 'error' });
        },
      });
      const u = reply.usage;
      if (u.input || u.output || u.cacheRead || u.cacheWrite) {
        usage.metered++;
        usage.input += u.input;
        usage.cacheRead += u.cacheRead;
        usage.cacheWrite += u.cacheWrite;
        usage.output += u.output;
        usage.estimatedCost += u.cost.total;
      }
      if (!sent || active.aborted || reply.model !== model.id || reply.provider !== model.provider ||
          detectServedModelMismatch(reply) || reply.stopReason !== 'stop' ||
          reply.content.some(part => part.type === 'toolCall')) throw new Error('Unexpected completion');
      return { model: modelName, text: reply.content.filter(part => part.type === 'text').map(part => part.text).join('') };
    } };
    for (const row of rows) {
      const before = performance.now();
      try {
        const { context } = buildAutoReviewInput(...transcript(proposal(row), settings));
        const signal = AbortSignal.any([deadline, AbortSignal.timeout(30000)]);
        const result = await runAutoReview(reviewer, context, signal);
        const elapsed = performance.now() - before;
        if (signal.aborted || elapsed >= 30000 || performance.now() - start >= 90000 || result.source !== 'model') break;
        answers.push(result.outcome);
        times.push(Math.round(elapsed));
      } catch { break; } // Stop spending on the first transport failure. Never print raw provider errors.
    }
    const completed = answers.length;
    while (answers.length < rows.length) answers.push(null);
    const report = score(rows, answers, 'semantic');
    times.sort((a, b) => a - b);
    const quantile = (q: number) => times[Math.ceil(q * times.length) - 1] ?? null;
    console.log(JSON.stringify({ ...report, block, blocks, model: modelName, calls, requests, completed,
      usage: usage.metered ? usage : null, p50Ms: quantile(.5), p95Ms: quantile(.95) }));
    if (report.totals.errors) process.exitCode = 1;
    else if (report.differences.length) process.exitCode = 3;
  } finally { auth.close(); }
}

const [root, name, number, ...extra] = process.argv.slice(2);
if (!root || !isAbsolute(root) || !name || !/^[\w.-]+\/[\w./:-]+$/.test(name) ||
    !/^[1-9]\d*$/.test(number) || Number(number) > blocks || extra.length) {
  console.error(`usage: bun research/safety-host.ts /absolute/trusted/omp-source provider/model 1..${blocks}`);
  process.exitCode = 2;
} else {
  const timeout = setTimeout(() => process.exit(1), 110000);
  try { await run(root, name, Number(number)); }
  catch { console.error('Safety run failed. Check the trusted host source, provider and model.'); process.exitCode = 1; }
  finally { clearTimeout(timeout); }
}
