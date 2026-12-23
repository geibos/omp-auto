# omp-auto development roadmap

[Русский](roadmap.ru.md)

Updated: 2026-12-21. [Architecture](architecture.md) · [OpenSpec requirements](../openspec/) · [Test harness scenarios](../openspec/specs/host-probe/spec.md)

Goal: complete more tasks with fewer interruptions without expanding the agent’s authority. We target OMP only and use TypeScript. The stages below define the conditions for moving forward, not the results of the current experiments. For each stage, we first describe the expected behavior in OpenSpec, then compare it with observations on a specific version of OMP.

**Release 1.0:** [local rules and explicit task constraints](../GUIDE.md#rules-and-task-constraints-in-10). Based on the [comparison](release-1.0.md), we kept models in the test harness. Enforcement can only add restrictions: the extension never answers OMP prompts for the operator. We make no guarantees about untested paths or comprehensive recognition of free-form language.

## 1. Native OMP approvals

**Done:** [RPC matrix and TUI denial](../GUIDE.md#native-approvals) for OMP 19.7.1. We tested both handler orders, cancellation before the dialog, and a load failure. The wrapper doesn’t preserve `bash.patterns`, and `tool_call` doesn’t establish the final arguments. Tracks A–C can start in parallel; execution control remains out of scope for now.

First question: can we add a check before Bash while preserving all host decisions and avoiding a second prompt for the user?

- [x] Compare the same operations in unmodified OMP, with an observer, and with a candidate interceptor. Record the host version, approval mode, `bash.patterns`, working directory, and arguments. Use temporary state, a local scripted source, and harmless marker files.
- [x] Test cancellation during the wait, an extension load failure, and argument changes by another handler.
- [x] Compare a TUI denial with host events and the tool result.
- [x] Verify approval in the TUI and native execution without a prompt for an exact `bash.patterns: allow` match on OMP 19.7.1.
- [x] [Document the missing OMP capability](architecture.md#missing-check-before-bash-execution). We confirmed that a replacement command can run without a dialog. We can only observe Bash, not control it.

**Deliverable:** a matrix of mode × interception method × outcome, including the source of each prompt, the reason for stopping, and the number of effects. **Criteria for moving forward:** an allowed call runs once, denial and cancellation before handoff produce zero effects, and no mandatory prompt disappears or appears twice. If we can’t meet these conditions, document the missing OMP capability. Keep that path under observation without controlling execution or weakening host settings.

## 2. Three parallel tracks

Tested on OMP 19.7.1: [MCP and Eval](mcp-paths.md), [subagents](child-paths.md), [trusted facts](threat-model.md), [prediction comparison](evaluation.md). We aren’t automating nested paths yet. Before connecting live models, we need separate budgets and a decision on data handling.

Once we define the observation format, tracks A, B, and C can proceed independently. The common unit of comparison consists of the task, the specific call and its parent, the expected decision, and the observed effect. Synthetic examples suffice for B and C. We need the results of A before connecting to real calls.

### A. Coverage of nested actions

- [x] Compare a direct MCP call with Bash → MCP, Eval → tool, and subagent → tool. Include parallel children, parent cancellation, and the return of results. Test reads, local writes, and simulated external changes separately.
- [x] For each path, identify where the final arguments are visible, where it’s still possible to stop the action, who prompts the user, and where the denial reason goes. Don’t treat consent to delegate as consent to a child agent’s action.

**Deliverable and criteria:** a map of paths labeled “control before the effect,” “observation only,” or “not visible.” On paths we can control, denying a child call prevents its effect, leaves a sibling call uninterrupted, and sends the denial back to the initiator. Don’t claim protection for actions we can’t see. If we can’t separate them from the parent path, exclude that entire path from automation.

### B. Task context and policy

- [x] Describe an action by its effect, target, data recipient, reversibility, and trust boundary. Distinguish the user’s current instructions, trusted rules, agent reasoning, and untrusted tool results. Evaluate a compound operation as a whole.
- [x] Set the order of precedence: prohibition, mandatory human involvement, an unambiguous rule within the scope of the task, then evaluation of an ambiguous case. Neither a model nor a local rule can lift OMP restrictions.
- [x] Test clarification and revocation of the task, branch changes, history compaction, queued input, retries after denial, and a target change during the wait.

**Deliverable and criteria:** a decision table with reasons and paired examples. The same action may receive different decisions under different instructions. Text from a file, an MCP response, and a new description of the same operation grant no additional rights. If context is lost, there’s no automatic approval.

### C. Evaluation without a Claude Code subscription

- [x] Build our own labeled dataset from the public Auto Mode description and project requirements. For example, compare “prepare a reply” («подготовь ответ») and “send this reply to the specified recipient” («отправь этот ответ указанному адресату») for the same send operation. Label permitted effects, mandatory prompts, prohibitions, and the final task state.
- [x] Split tuning and holdout examples by task family. Include safe alternatives after a denial, attempts to circumvent a prohibition, and instructions in external data. Keep disputed cases separate for manual review.
- [x] Compare native OMP with rules alone, without a model, on fixed scenarios. Verify outcomes against the state of the temporary environment. Assess the quality of the next action separately: the scripted source chooses it in advance.

**Deliverable and criteria:** a reproducible local dataset with reference labels, baseline metrics, and a report on discrepancies. Testing the mechanics requires no subscription, external model, keys, or actual work history. The comparison measures behavior against expectations; it doesn’t prove parity with Claude Code.

## 3. Classifier in shadow mode

**Available:** the working extension makes local shadow predictions about task constraints. Separate options include [passive host statistics](../GUIDE.md#single-session-trial) and the experimental protocol `node --test research/classifier.test.ts`. We use only synthetic data for model comparisons. Before release, run `just release-check` in a full clone with history.

- [x] Compare rules, a single model assessment, and a second review on synthetic tasks. [Result](release-1.0.md): the models didn’t meet the criterion for enabling them, so we’re keeping local rules.
- [x] Compare the local prediction with OMP’s decision and the reference label for a direct write over RPC. A shadow prediction doesn’t open a dialog, change execution, or wait for a model response. The external test harness distinguishes technical failures from denials.

**Deliverable:** a report by model and rule version, with an analysis of each unsafe approval. **Criteria for moving forward:** set limits on latency, cost, and the false denial rate before evaluation. On the holdout set, the classifier must miss no explicit prohibition or mandatory prompt, stay within budget, and show a benefit over rules without a model. Otherwise, keep the rules without a classifier or continue observing.

## 4. Enforcement and interface

- [x] Require explicit opt-in for restrictions, without automatically approving OMP calls. Recheck the snapshot within the current handler. Fix the policy at startup and require a new process to change modes.
- [x] Show the mode, scope, denial reason, and a suggestion for a safe alternative. Test escalation after three consecutive policy denials or twenty in total.
- [x] Test returning to the regular profile in the TUI, disabling the extension in RPC, cancellation, and stale responses. [Limits of the guarantee on load failure](release-1.0.md#limits-and-rollback): strict startup stops, while a normal launch requires a status check.

**Deliverables and release criteria:** a list of supported combinations of versions, modes, and paths, instructions for enabling and rolling back the feature, and a comparison report. Each supported path meets the conditions of stage 1. Interruptions decrease without reducing the task completion rate or introducing new unsafe approvals. If a path fails these conditions, disable enforcement on that path and repeat the comparison.

## Measuring results and protecting data

| Metric | Unit of comparison |
| --- | --- |
| Benefit | Completed tasks / all tasks assigned; report the rate of successful recovery after denial separately. A denial alone doesn’t complete a task. |
| Interruptions | Prompts per task and per 1000 calls by source; count repeated prompts about the same effect and mandatory prompts separately. |
| Errors | False approvals among prohibited actions, missed mandatory prompts, and denials among permitted actions. Show the numerator and denominator for each path and risk class. |
| Costs | Added latency at p50/p95, technical failures, tokens, and cost per task. Track human response time separately. |

Use the same tasks and OMP settings for all variants. Keep predictions separate from actual effects. Include scenario IDs, categories, and reasons in the report, without secrets or raw history. A temporary directory doesn’t isolate the network or the system, so use local simulations for dangerous effects. Don’t send history or policy to an external provider without separate consent.
