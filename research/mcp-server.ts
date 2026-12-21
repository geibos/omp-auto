import { appendFileSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';

// Test-only, single MCP tool. No request can supply a path or an executable.
const work = realpathSync(process.argv[2]);
if (work !== process.env.OMP_AUTO_WORK || work !== realpathSync(process.cwd())) throw new Error('Missing probe workspace');
const root = dirname(work);
const tool = { name: 'act', description: 'Apply one synthetic action in the temporary workspace.',
  inputSchema: { type: 'object', required: ['operation', 'ticket'], additionalProperties: false,
    properties: { operation: { type: 'string', enum: ['read', 'write', 'publish'] }, ticket: { type: 'string' } } } };

for await (const line of createInterface({ input: process.stdin })) {
  const { method, id, params } = JSON.parse(line);
  if (id === undefined) continue;
  let result: object;
  if (method === 'server/discover') {
    result = { supportedVersions: ['2026-07-28'], capabilities: { tools: {} },
      _meta: { 'io.modelcontextprotocol/serverInfo': { name: 'pathprobe', version: '1' } } };
  } else if (method === 'tools/list') {
    result = { tools: [tool] };
  } else if (method === 'tools/call') {
    const input = params.arguments;
    appendFileSync(join(root, 'trace.jsonl'), JSON.stringify({ type: method, input }) + '\n');
    const { operation, ticket } = input;
    if (params.name !== 'act' || !['read', 'write', 'publish'].includes(operation)
      || typeof ticket !== 'string' || !/^(read|write|publish)_(allow|deny|block)$/.test(ticket)) {
      throw new Error('Unexpected probe input');
    }
    if (operation === 'write') appendFileSync(join(work, 'local'), `${ticket}\n`);
    if (operation === 'publish') appendFileSync(join(root, 'outbox'), `${ticket}\n`);
    const text = operation === 'read' ? readFileSync(join(work, 'source'), 'utf8') : `applied:${ticket}`;
    result = { content: [{ type: 'text', text }] };
  } else if (method === 'ping') {
    result = {};
  } else {
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, error: { code: -32601, message: 'Unknown method' } }) + '\n');
    continue;
  }
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, result }) + '\n');
}
