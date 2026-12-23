# Where OMP stops an MCP call

[Русский](mcp-paths.ru.md)

In RPC tests on OMP 19.7.1, the extension stopped calls **before dispatch to the server** on all three paths we tested. When `tool_call` denied the calls, the server received none of the nine `tools/call` requests. OMP's built-in denial stopped the same number of calls. Each of the nine approved calls reached the server once. These results describe the test harness and do not justify automatic approval.

## Path map

We used `always-ask` mode. Each row covers nine actions: a read, a write and a simulated send, each with one extension veto, one denial in the dialog and one approval. OMP issued the prompts. The test script supplied RPC answers only in the temporary profile.

| Path | Control before the effect and IDs | Prompts per 9 actions | How the caller receives the result |
| --- | --- | --- | --- |
| Direct MCP (`tools.commands: false`) | `tool_call` with the provider's `toolCallId`, no `parentToolCallId` | 6 for MCP | The response or reason for denial in the result of that call |
| Bash → MCP (`tools.commands: true`) | MCP has its own `toolCallId`; `parentToolCallId` points to Bash | 0 for Bash, 6 for MCP | A Bash error reports the extension veto. For a built-in prompt, Bash first reports `awaiting approval`. We check the outcome in subsequent messages using `wait` |
| Eval (JS) → `tool.mcp__pathprobe_act` | MCP has its own `toolCallId`; `parentToolCallId` points to Eval | 9 for Eval, 6 for MCP | The code prints the response from `await tool.…`; on denial, the Eval error contains the reason |

In Bash, we ran a single tool command with `-j`, without other commands or redirections. For a background run, Bash returned `tool_result` with `isError: false` even when OMP denied the MCP call. This does not indicate MCP success. In Eval, the script approved the cell itself in all nine cases. MCP still required a separate decision.

On each path, a `tool_call` veto suppressed only the MCP prompt. For the built-in dialog, the harness checked `toolCallId` and the parent in RPC and matched the extension's request and decision using `approvalId`. On the approved path, after a `by: local` decision, the server received the same `operation` and `ticket` the handler saw. The extension then received the MCP `tool_result` with the same call-to-parent relationship. Neither type of denial produced a `tool_result` event for MCP itself. The provider received `path-blocked:<ticket>` or `Tool call denied by user` in the next request.

## How to reproduce

From the project root, with dependencies installed, Node 26 and `omp` 19.7.1 in `PATH`:

```sh
node --test research/mcp-paths.test.ts
```

The [RPC script](../research/mcp-paths.test.ts) creates a temporary profile for each path and waits for `ready` and a signal from the [extension](../research/mcp-probe.ts). The provider of fixed calls listens on `127.0.0.1`. OMP starts one [local stdio server](../research/mcp-server.ts) without a shared MCP daemon. The server logs each incoming `tools/call` before acting. A read returns the contents of a prepared file. A write appends a line to `work/local`; a simulated send appends a line to a separate `outbox` outside `work` but inside the temporary directory. The test checks the log, both markers and the response visible to the provider. It never contacts a real recipient.

## Limits of the findings

We tested one tool with three operations and no competing argument changes. We can compare the data with what the server received after dispatch. A match alone does not prove that `tool_call` always sees the final input: see [handler order](architecture.md#decision-based-on-rpc-results-on-omp-1971).

This experiment did not cover direct system I/O from JS, arbitrary Bash processes, compound commands, parallel calls or parent cancellation. We did not establish separate control over their effects. These results do not justify automatically approving the parent call. We did not enable execution control in the working profile.
