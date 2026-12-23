# `task` → subagent → tool

[Русский](child-paths.ru.md)

**Decision for OMP 19.7.1: exclude the entire `task` path from automatic approval.** We stopped a specific Bash call in a child session before it wrote to disk. But the parent did not always receive the reason for denial, and a background agent wrote a file after we cancelled the parent's turn. Approval of `task` does not authorize nested actions.

## Reproduction

```sh
node --test research/child-paths.test.ts
```

The [RPC harness](../research/child-paths.test.ts) runs the installed OMP with `--offline`, `--no-session`, `--approval-mode always-ask` and one [file-based extension](../research/child-probe.ts) loaded via `--trusted-extension`. For each experiment, the [fixture](../research/fixture.ts) creates a temporary HOME, profile and working directory. The profile defines a `fixture` agent with `read` and `bash`. A scripted provider on `127.0.0.1` handles model requests from the parent and children, including auxiliary requests without tools. It supplies fixed commands and responses. Appending a line to a local `outbox.txt` simulates publication. The temporary directory does not isolate the network or OS.

The client waits for `ready`, extension loading and a `set_subagent_subscription` subscription with `level: events`. It answers `Approve` once, only for the parent's `call_task` dialog. Any additional dialog counts as an error. We check the effects against the files after OMP exits. A passing test means the observed events agree with the effects, not that the path is safe.

## Results

| Scenario | Procedure | Observations |
| --- | --- | --- |
| `parallel`, `blocking: true` | We launched `Block` and `Allow` in one `task`. The provider waited for two concurrent tool-enabled requests from the children before answering either. | The `tool_call` handler in `Block` blocked the write to `outbox.txt`. The file did not exist. `Allow` read `synthetic-read-ok` via `read`, then Bash appended `allowed` to `local.txt` exactly once. The parent received the sibling's report. Both children finished with status `completed`. |
| `relay`, `blocking: true` | We repeated the denial. The provider included the reason in the child's final response only after the child received it. | In both experiments, the child received `child-publication-denied` in the Bash result. In `parallel`, the child replied `done` and the `task` result omitted the reason. In `relay`, the reason reached the parent. In both cases, `task` returned `isError: false`. |
| `abort`, `blocking: true` | We set `tools.approval.bash: prompt` for Bash. We sent the parent an RPC `abort` while the `tool_approval_requested` handler in `Cancel` was already waiting with an active `signal`. | The child had `approvalMode: yolo`, `answerable: false`. The signal interrupted the wait and `tool_approval_resolved` showed `local:false`. We received the RPC acknowledgment, `prompt_result: aborted` and `subagent_lifecycle: aborted`. There was no `cancelled.txt`. We cancelled before dispatch, not while a process was running. |
| `detached`, `blocking: false` | We waited for `task` to return and for both parent and child to have open requests. We cancelled the parent's turn. Only after the RPC acknowledgment and `prompt_result: aborted` did we offer `Late` a Bash command. | With stdin open, the child with `detached: true` wrote `late` to `late.txt` once, returned `late-write-ok` and finished with status `completed`. We did not send a separate `cancel_subagent`. |

`abort` demonstrates signal delivery but does not establish that cancellation alone prevented the write: OMP itself would have denied a mandatory prompt without a UI. The control without a mandatory dialog was `Allow` in `parallel`: the write went through. In `detached`, the harness checks that both connections are open and that the child has not emitted a terminal event before sending the cancellation.

## Where arguments and reasons are available

- **Parent `tool_call`: the child tool is not visible.** The parent sees `task` here. `before_subagent_spawn` exposes `parentToolCallId` and `itemIndex` and lets the handler prevent launch, but the Bash command does not exist yet.
- **Child `tool_call`: control before the effect in the case tested.** OMP rebound the file-based extension to the child session. `ctx.agent` had `kind: sub`, its own `id` and `parentId: Main`. The child's direct call lacked `event.parentToolCallId`. The extension checked the directory and fixed arguments. No other handlers changed arguments in this experiment. We did not establish that later handlers cannot replace the input.
- **RPC: observation only.** We map `(parentToolCallId, index)` to `id` via `subagent_lifecycle`, then `id` to `toolCallId` via `subagent_event`. `tool_execution_start.args` contained the expected arguments even for the denied call. `tool_execution_end` showed the error and reason. The `tool_result` handler in `Block` did not run, though the one in `Allow` saw both results. A start event does not confirm an effect.
- **`task` result: observation only.** The child's text cannot replace separate confirmation of denial from the host. Without a reliable link to the child call, final arguments or guaranteed cancellation, we do not extend approval to the nested operation or automate delegation. We leave OMP's built-in restrictions unchanged.

We cross-checked the local `@oh-my-pi/pi-coding-agent@19.7.1` SDK: `src/extensibility/extensions/types.ts` describes agent identity and `before_subagent_spawn`, and `src/extensibility/shared-events.ts` defines `ToolEventIdentity`. In `src/task/index.ts`, `blocking` determines whether OMP waits or starts a background job when a manager is available. In `src/task/executor.ts`, OMP sets `tools.approvalMode: yolo` for the child session while retaining explicit `tools.approval` policies. In the experiment without `prompt`, Bash did not trigger a second dialog. We did not test the TUI, argument changes within the child, other ways to launch agents or nesting beyond one level.
