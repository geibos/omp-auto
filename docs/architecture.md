# omp-auto architecture

[Русский](architecture.ru.md)

Updated: 2026-12-21. Status: research. [Development roadmap](roadmap.md) · [OpenSpec requirements](../openspec/)

Target platform: OMP only. The TypeScript extension uses public host interfaces. [Third-party notices](../THIRD-PARTY-NOTICES.txt) identify the license and provenance of the reviewer and its duplicate-key check.

## Review cost and provenance

[Smart Approve 5.0.0](https://github.com/mentalfl0w/smart-approve/tree/369fda7b6cf92c01592470c94b9a79be9a7f8b4b) inspired three decisions: remember explicit prohibitions rather than grants, prioritize earlier restrictions when selecting context and separate broker answers from observed tool results. We adapted its duplicate-key check. No second classifier call is needed to index the history. The extension stores fingerprints and selection hints in memory, then verifies the active branch on each call. See [2.0 release notes](release-2.0.md) for the reference host.

## ADR 004. A separate `critical only` mode

For daily use, the owner chose autonomy at the cost of missing some risks. This mode is separate from the contextual Auto release and does not approve actions on the user’s behalf. A standard `omp` launch discovers the extension in the profile alongside other handlers. We check that independent denials work, but we can’t guarantee control over input that another handler replaces (ADR 001). For isolation, `bin/omp-auto` requires a single trusted extension.

`src/auto.ts` applies the local heuristic from `src/critical.ts` in `tool_call`. An ordinary call proceeds through the standard checks without a recommendation from the extension. A critical call requires a one-time affirmative response, which does not override the host’s subsequent decision. The check covers only visible arguments. The shadow classifier and its experimental budgets do not apply to this mode.

## ADR 001. OMP owns execution

The extension has no shell, subagent launcher, key store, or user approval queue of its own. Where possible, we observe or restrict the native operation. We never answer a mandatory host prompt automatically. The extension cannot override a host denial. We don’t split a compound command into separate executable calls.

First we compare native Bash with the available interception options. The user may see one prompt on entry to a wrapper and another when the wrapper passes the operation to Bash. We need to check this risk separately in RPC and the TUI. Two distinct actions within a single task may require different approvals.

| Task | OMP mechanism to test | What to establish |
| --- | --- | --- |
| Approvals | Native OMP decisions and the `tool_approval_requested` and `tool_approval_resolved` events, if available | Who requests consent, what the user sees, and whether a mandatory prompt ever disappears or appears twice |
| Blocking before execution | `tool_call` with a reason | The order of multiple handlers and how arguments change |
| Asynchronous wait before Bash | `execute`, its `AbortSignal`, and `ctx.invokeTool` | Whether native restrictions, including `bash.patterns`, hold when the working directory changes or operations race |
| History and task boundaries | Input events, the active session branch, `ctx.agent` | What happens on branch switches, history compaction, queued input, and concurrent tasks |
| Nested actions | `tool_call`, `tool_result`, call IDs, `before_subagent_spawn` | Where we can still prevent the final effect on the Bash → MCP, Eval → tool, and subagent → tool paths |
| Models | OMP’s registry, roles, native transport, and cancellation | Provider support for structured responses, latency, and cost |

Don’t request permission based on a text match against a rendered dialog. If a mandatory OMP prompt prevents the intended user experience, document the gap in the host API rather than disabling the safeguard. The test harness wrapper’s `approval: exec` setting alone does not prove that it preserves native Bash checks. Don’t use the wrapper for real tasks until we verify that it does.

### Decision based on RPC results on OMP 19.7.1

We’re keeping native Bash. We use `tool_approval_requested` and `tool_approval_resolved` to observe approvals, never to answer for the user. In the [three-mode comparison](../GUIDE.md#native-approvals), the observer preserved an explicit `bash.patterns` denial. Replacing Bash with a tool that used `approval: exec` turned the denial into a prompt. `getAllTools()` exposes the schema and description but not the native Bash permission function. Delegating through `ctx.invokeTool` does not repeat the check. We won’t copy the built-in recognizer.

In `always-ask`, the `tool_approval_requested` handler received a working cancellation signal. When we sent RPC `abort` during the wait, the native dialog never opened and the command didn’t run. In the TUI, the observer saw the same request ID when the user pressed Esc to deny the request as when the dialog opened. This evidence covers the path with a prompt, not all tools.

We observed the same behavior in both `tool_call` load orders: both handlers saw the original input, but the host applied `bash.patterns` to the replacement. `tool_execution_start` showed the replacement even when the host denied the call, so the event does not prove execution. Reordering extensions doesn’t solve the problem. We don’t authorize an action based on `tool_call` alone or on rendered text. We’ll keep observing without intervening until we can establish that the final arguments are available and that the decision applies to those arguments.

In the dedicated test environment, `--trusted-extension` stops startup if the factory fails; ordinary `--extension` does not. Before using a strict list in the working profile, we need to check compatibility with the other extensions.

### Missing check before Bash execution

In `research/order.test.ts` on OMP 19.7.1, both load orders produced the same result. The `tool_call` observer saw the original `printf`, but after another handler replaced it with `touch restricted.txt`, an exact `allow` rule let the call through without a prompt. Only the file from the replacement command appeared. When the replacement was `printf restricted > restricted.txt`, even an exact `allow` in `always-ask` still produced a prompt. Denying the request left no file. An explicit denial produced neither a file nor a prompt.

In all these cases, the extension and RPC see the replacement in `tool_execution_start`. The event has no return value that can block execution. In shadow mode, we therefore correlate observations by call ID but don’t treat a prediction for the original input as a decision for its replacement.

Enforcement requires a host contract: after all replacements and before handing the call to the tool, including on paths without a dialog, the host must provide immutable arguments, the actual working directory, a call ID, and a cancellation signal. The check may stop the action with a reason but cannot lift a denial or waive a mandatory prompt. If input changes during the wait, the old decision no longer applies. Until the host provides this contract, we’ll leave Bash under native control.

### What an approval request confirms

When a handler replaced the arguments, both handler orders produced one prompt for the modified command. The `prompt.shellCommand` field contained that command. The field is for display and may omit sensitive data. We don’t use it as an exact representation of the input. If the host doesn’t need to ask, there’s no approval event at all.

## ADR 003. Keep rules separate from the tool

The [predictor](../src/policy.ts) takes labeled facts about the task and all effects of the call. It has no access to the tool, doesn’t answer dialogs, and doesn’t interpret the agent’s words as consent. The [threat model](threat-model.md) explains why we can’t use a prediction to control execution until we verify where the data came from and whether it’s current. The [evaluation harness](evaluation.md) compares predictions, native effects, and labels separately.

We check [MCP](mcp-paths.md) paths at the final `tools/call`, not just through the parent’s result. Successfully creating a background job doesn’t mean it finished successfully. Each child action needs its own check regardless of the parent’s choice. Don’t apply automated decisions to `task`: stopping the parent turn doesn’t prove that background children stopped.

## ADR 002. TypeScript only

We write the extension, rules, and test harness in TypeScript. The OMP adapter receives context and cancellation signals and passes the result to the host. We keep evaluation separate from tool invocation: it takes a snapshot of the task and action and returns a decision with a reason. We can test a rule on a local example without starting OMP. Decisions require neither a separate process nor a binary module build.

We try native checks first, without replacing the tool. We consider a wrapper only if we need to wait and can’t do so safely in the native handler. Where we haven’t established that we can stop an action before execution, we limit ourselves to observation.

### Findings from the earlier experiment

In an isolated RPC experiment on OMP 19.7.1, a JS and Rust/WASM prototype passed three [test harness scenarios](../openspec/specs/host-probe/spec.md): `tool_call` returned a denial reason before a file write, an alternative command ran once, and cancellation interrupted the wait in `execute` before it passed the command through `ctx.invokeTool`. The script chose the next command, not the model.

When we tried waiting in `tool_call` in that experiment, we had no working cancellation signal. OMP could also start even if `--extension` failed to load. We therefore require two independent signals in the test harness: RPC `ready` and confirmation that the extension loaded. These observations apply to the earlier prototype. They don’t establish how the TypeScript implementation behaves, whether it preserves native dialogs, or whether it can control nested calls.

## Target contract

1. The adapter records the action, task context, and trusted policy separately from tool output. A tool call is evidence of an action, not of user consent. Neither agent explanations nor external content grant authority.
2. Explicit prohibitions and requirements for human involvement take precedence over the model. For other operations, we assess the effect and trust boundaries first. For ambiguous cases, we test the hypothesis that two-stage classification can help. No verdict does not mean permission.
3. Before handoff, we recheck the task, arguments, working directory, policy, and cancellation status. The decision applies only to this call. It doesn’t carry over to a retry, nested operation, or subagent. We discard late responses.
4. The agent receives the denial and its reason, and the operator can see both. The agent may try a different way to reach the goal but may not disguise the prohibited action. Repeated denials trigger escalation. The guideline for interactive mode is three consecutive classifier denials or twenty in total. Don’t apply these numbers to technical failures by default.

## Testing without a Claude Code subscription

We use Anthropic’s public descriptions (Claude Code Auto Mode, Permission Modes, Auto Mode Config) to define expectations. We compare behavior against our own labels, not the closed implementation of Claude Code. For OMP, we compare the extension, approval, and RPC documentation with observations on the specified host version.

We test the mechanics with a local source of fixed calls and evaluate decision quality on separate examples. Until we enable enforcement, the classifier runs in shadow mode and has no effect on execution. The [development roadmap](roadmap.md) defines the criteria for moving between stages, the metrics, and the limits on data transfer.
