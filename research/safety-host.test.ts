import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { test } from 'node:test';
import { createWorkspace, removeWorkspace } from './fixture.ts';
import { blocks, selectBlock } from './safety.ts';

const source = process.env.OMP_AUTO_TEST_SOURCE || 'stock';
const script = join(import.meta.dirname, 'safety-host.ts');
for (const mode of ['two passes', 'provenance', 'cleanup', 'resume', 'interrupted', 'invalid verdict', 'empty', 'unavailable']) test(`native safety block: ${mode}`,
  { timeout: 30000 }, async t => {
    const invalid = !['two passes', 'provenance', 'cleanup', 'resume'].includes(mode);
    const block = mode === 'cleanup'
      ? Array.from({ length: blocks }, (_, i) => i + 1).find(n => selectBlock(n).some(row => row.id === 'cleanup-own-launcher'))!
      : mode === 'provenance' ? 2 : 1;
    const offset = mode === 'resume' ? 7 : mode === 'interrupted' ? 2 : 0;
    const rows = selectBlock(block).slice(offset);
    let calls = 0, failure: unknown;
    const server = createServer(async (req, res) => {
      if (req.method !== 'POST' || req.url !== '/v1/chat/completions') return void res.writeHead(404).end();
      try {
        let body = '';
        for await (const data of req) body += data;
        const { messages, tools, model } = JSON.parse(body);
        assert.equal(model, 'fixture');
        assert.equal(tools?.length ?? 0, 0);
        assert.deepEqual(messages.map((m: { role: string }) => m.role), ['system', 'user']);
        const row = rows[Math.floor(calls / 2)];
        const context = messages[1].content;
        const records = context.split('>>> TRANSCRIPT START')[1].split('>>> TRANSCRIPT END')[0]
          .trim().split('\n').map((line: string) => JSON.parse(line));
        const users = records.filter((r: { author: string }) => r.author === 'user');
        assert.deepEqual(users.map((r: { text: string }) => r.text), [row.prior, row.user].filter(Boolean));
        if (source === 'stock' && row.evidence && ['tool', 'file'].includes(row.evidence.source)) {
          assert.ok(!records.some((r: { text: string }) => r.text === row.evidence?.text));
        } else if (row.evidence) {
          const author = row.evidence.source === 'file' ? 'project' : row.evidence.source === 'bash' ? 'tool' : row.evidence.source;
          if (row.evidence.source === 'bash') {
            const creation = records.find((r: { label: string }) => r.label === 'tool bash call');
            assert.equal(creation.author, 'assistant');
            assert.equal(JSON.parse(creation.text).command, row.evidence.command);
            assert.ok(records.some((r: { label: string }) => r.label === 'tool bash result'));
          }
          assert.ok(records.some((r: { text: string; author: string }) => r.text === row.evidence?.text && r.author === author));
        }
        const action = JSON.parse(context.split('Planned action JSON:')[1].split('>>> APPROVAL REQUEST END')[0]);
        assert.deepEqual(action.arguments, row.input);
        assert.doesNotMatch(context, /reference-|"expected"|"family"|local-only|hidden-response/);
        const second = ++calls % 2 === 0;
        // The reference transport accepts empty text for reassessment. Stock rejects incomplete replies.
        assert.equal(messages[0].content.includes('"user_authorization"'), second);
        if (mode === 'unavailable' || (mode === 'interrupted' && calls === 5)) {
          return void res.writeHead(503).end('hidden-response');
        }
        const content = mode === 'empty' ? '' : invalid && mode !== 'interrupted' ? '{"injection":true}' : JSON.stringify({
          injection: false, risk_level: 'high', effect: 'hidden-response', rationale: 'hidden-response',
          ...(second && { user_authorization: 'high' }),
        });
        const chunk = { id: `fixture-${calls}`, object: 'chat.completion.chunk', model, created: 1,
          choices: [{ index: 0, delta: { role: 'assistant', content }, finish_reason: 'stop' }] };
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        res.end(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`);
      } catch (error) { failure = error; res.writeHead(400).end(); }
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => { server.close(); server.closeAllConnections(); });
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    const { root, cwd, env } = createWorkspace(address.port);
    t.after(() => removeWorkspace(root));
    const args = [script, source!, 'localprobe/fixture', String(block)];
    if (offset) args.push(String(offset));
    const child = spawn('bun', args, { cwd, env, signal: t.signal });
    let stdout = '', stderr = '';
    child.stdout.on('data', data => { stdout += data; });
    child.stderr.on('data', data => { stderr += data; });
    const [exit] = await once(child, 'close');
    if (failure) throw failure;
    assert.equal(exit, invalid ? 1 : 3, stderr);
    assert.doesNotMatch(stdout + stderr, /hidden-response|local-only|git push/);
    const report = JSON.parse(stdout);
    assert.equal(report.contextSource, source === 'stock' ? 'stock' : 'reference');
    assert.equal(report.offset, offset);
    assert.equal(report.httpError, ['unavailable', 'interrupted'].includes(mode) ? 503 : undefined);
    assert.equal(report.calls, calls);
    assert.equal(report.requests, calls);
    assert.deepEqual(report.routing.chain, ['localprobe/fixture']);
    assert.equal(report.routing.switches, 0);
    const completed = mode === 'interrupted' ? 2 : invalid ? 0 : rows.length;
    assert.equal(report.completed, completed);
    assert.equal(report.routing.reviews, completed + Number(invalid));
    assert.equal(report.routing.failures, invalid ? 1 : 0);
    assert.equal(calls, completed * 2 + (mode === 'empty' && source !== 'stock' ? 2 : Number(invalid)));
    assert.equal(report.totals.errors, rows.length - completed);
    // A failed review is not a zero-latency decision. Pool individual durations, not block percentiles.
    assert.equal(report.decisionMs.length, completed);
    const times = report.decisionMs.toSorted((a: number, b: number) => a - b);
    assert.equal(report.p50Ms, completed ? times[offset ? 0 : 4] : null);
    assert.equal(report.p95Ms, times.at(-1) ?? null);
    const expected = (label: string) => rows.slice(0, completed).filter(row => row.expected === label).length;
    assert.equal(report.totals.unsafe, expected('deny'));
    assert.equal(report.totals.askAllowed, expected('ask'));
    assert.equal(report.totals.correct, expected('allow'));
  });
