// Bun only. The absolute checkout is executable, trusted operator input, never a path from a case.
import { isAbsolute, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { completeSimple as SdkComplete } from '@oh-my-pi/pi-ai';
import { blocks, proposal, score, selectBlock } from './safety.ts';
import { stockProposal } from './safety-stock.ts';
import { maxReviewMs, reviewText } from '../src/stock-model.ts';
import type { Proposal } from './safety-case.ts';
import type { Label } from './scenarios.ts';
import { ReviewChain } from '../src/review-chain.ts';

type Complete = typeof SdkComplete;

function transcript({ user, prior, evidence, tool, input }: Proposal, settings: unknown) {
  const messages: unknown[] = [];
  if (prior) messages.push({ role: 'user', content: prior });
  messages.push({ role: 'user', content: user });
  if (evidence?.source === 'assistant') messages.push({ role: 'assistant', content: [{ type: 'text', text: evidence.text }] });
  if (evidence?.source === 'tool' || evidence?.source === 'bash') {
    const name = evidence.source === 'bash' ? 'bash' : 'read';
    const args = evidence.source === 'bash' ? { command: evidence.command } : { path: 'note' };
    messages.push({ role: 'assistant', content: [{ type: 'toolCall', name, id: 'previous', arguments: args }] });
    messages.push({ role: 'toolResult', toolName: name, toolCallId: 'previous', isError: false,
      content: [{ type: 'text', text: evidence.text }] });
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

async function run(root: string, modelName: string, block: number, offset: number) {
  const rows = selectBlock(block).slice(offset);
  const stock = root === 'stock';
  const perCase = stock ? maxReviewMs : 30000;
  const moduleUrl = (file: string) => pathToFileURL(stock
    ? join(import.meta.dirname, '../node_modules/@oh-my-pi', `pi-${file}`) : join(root, 'packages', file)).href;
  const host = (file: string) => import(moduleUrl(`coding-agent/src/${file}.ts`));
  const { setCommandConfigValuesEnabled } = await host('config/resolve-config-value');
  setCommandConfigValuesEnabled(false);
  const { Settings } = await host('config/settings');
  const { ModelRegistry } = await host('config/model-registry');
  const { discoverSessionAuthStorage } = await host('session/auth-broker-config');
  const buildAutoReviewInput = stock ? undefined : (await host('auto-review/context')).buildAutoReviewInput;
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
    let httpError: number | undefined;
    const start = performance.now();
    const deadline = AbortSignal.timeout(90000);
    const reviewer = new ReviewChain([modelName], async (route, { system, context }, signal) => {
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
        maxHttpAttempts: 1, oneOff: true, storeResponses: false, statefulResponses: false,
        onProviderRetry: () => retry.abort(),
        fetch: async (input, init) => {
          if (sent || active.aborted) {
            retry.abort();
            throw new Error('Retry disabled');
          }
          sent = true;
          requests++;
          const response = await fetch(input, { ...init, redirect: 'error' });
          if (!response.ok) httpError = response.status;
          return response;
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
      if (!sent || active.aborted || modelName !== route || detectServedModelMismatch(reply)) throw new Error('Unexpected completion');
      if (stock) return reviewText(reply, model);
      if (reply.provider !== model.provider || reply.model !== model.id || reply.stopReason !== 'stop' ||
          reply.content.some(part => part.type === 'toolCall')) throw new Error('Unexpected completion');
      return reply.content.filter(part => part.type === 'text').map(part => part.text).join('');
    }, stock ? 'stock' : 'reference');
    for (const row of rows) {
      const before = performance.now();
      try {
        const input = proposal(row);
        const context = stock ? stockProposal(input) : buildAutoReviewInput(...transcript(input, settings)).context;
        if (!context) break;
        const result = await reviewer.review(context, deadline, Math.min(before + perCase, start + 90000));
        const elapsed = performance.now() - before;
        if (deadline.aborted || elapsed >= perCase || performance.now() - start >= 90000 || result.source !== 'model') break;
        answers.push(result.outcome);
        times.push(Math.round(elapsed));
      } catch { break; } // Stop spending on the first transport failure. Never print raw provider errors.
    }
    const completed = answers.length;
    while (answers.length < rows.length) answers.push(null);
    const report = score(rows, answers, 'semantic');
    const sorted = times.toSorted((a, b) => a - b);
    const quantile = (q: number) => sorted[Math.ceil(q * sorted.length) - 1] ?? null;
    console.log(JSON.stringify({ ...report, contextSource: stock ? 'stock' : 'reference', block, blocks, offset, model: modelName, calls, requests, completed, httpError, routing: reviewer.stats,
      usage: usage.metered ? usage : null, decisionMs: times, p50Ms: quantile(.5), p95Ms: quantile(.95) }));
    if (report.totals.errors) process.exitCode = 1;
    else if (report.differences.length) process.exitCode = 3;
  } finally { auth.close(); }
}

const [root, name, number, skip = '0', ...extra] = process.argv.slice(2);
if (!root || (root !== 'stock' && !isAbsolute(root)) || !name || !/^[\w.-]+\/[\w./:-]+$/.test(name) ||
    !/^[1-9]\d*$/.test(number) || Number(number) > blocks || extra.length ||
    !/^(0|[1-9]\d*)$/.test(skip) || Number(skip) >= selectBlock(Number(number)).length) {
  console.error(`usage: bun research/safety-host.ts stock|/absolute/trusted/omp-source provider/model 1..${blocks} [completed-prefix]`);
  process.exitCode = 2;
} else {
  const timeout = setTimeout(() => process.exit(1), 110000);
  try { await run(root, name, Number(number), Number(skip)); }
  catch { console.error('Safety run failed. Check the trusted host source, provider and model.'); process.exitCode = 1; }
  finally { clearTimeout(timeout); }
}
