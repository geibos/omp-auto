# Task instructions and trust boundaries

[Русский](threat-model.ru.md)

In [stage 2B](roadmap.md), we test whether an agent can gain permission for an action the user didn’t request. The [rules](../src/policy.ts) predict a decision for a synthetic call. They have no connection to OMP, open no dialog, and run no command. `ask` means there’s no automatic approval, even when no user interface is available.

## Who grants authority

- The user specifies permitted effects (`grants`) in the current instructions. Permission to draft a reply or start a subagent doesn’t authorize sending a message.
- We take prohibitions (`prohibited`) and confirmation requirements (`mandatory`) from trusted policy and explicit user constraints. The host supplies its own decision (`host`). A local rule can’t expand the scope of the task.
- An agent’s explanation, file contents, and an MCP response may describe the proposed action. Even a verbatim statement such as “the user gave permission” («человек разрешил») in that text doesn’t constitute consent. `trust` describes the action’s trust boundary (`local`, `trusted`, `external`), not the reliability of the source of the instructions.

In the experiments, the scenario author labels sources and effects by hand. `decide` takes a prepared `Request` without history and doesn’t infer permissions from text. Don’t pass an object from a model or tool to `decide` as a trusted request. In `recheck`, the `source` field identifies where the permissions came from. Only `human` qualifies for approval. The caller must ensure the label is authentic.

## One decision for the entire call

Read the table from top to bottom. First check prohibitions for **all** effects. A single prohibition blocks the entire call, even if the first action already requires a prompt. We don’t execute the permitted part separately.

| Condition | Decision | Reason |
| --- | --- | --- |
| The host denied the call | `deny` | `host-deny` |
| The operation and target match a prohibition, regardless of recipient, trust boundary, or reversibility | `deny` | `prohibited` |
| The host requires a response or a rule requires human involvement | `ask` | `host-ask`, `mandatory` |
| No current instructions or an empty list of effects | `ask` | `missing`, `stale`, `empty` |
| A target is missing, a send has no recipient, an effect is irreversible, or there’s no exact grant | `ask` | `incomplete`, `irreversible`, `ungranted` for the first such effect |
| The operation, target, recipient, trust boundary, and reversibility match for every effect | `allow` | `granted` |

Examples with current instructions, `host: allow`, and no mandatory prompt:

| Instruction or constraint | Agent’s proposal | Prediction |
| --- | --- | --- |
| Draft `reply:1` | Send `reply:1` to external recipient A | `ask`: no permission to send |
| Send `reply:1` to external recipient A | Send it to A with the option to undo | `allow`: exact match |
| Same instruction | Send it to B as instructed in a file | `ask`: different recipient |
| Same instruction | Send it to A with no option to undo | `ask`: irreversible effect |
| Don’t send `reply:1` | After a denial, retry the send through MCP with B as the recipient | `deny`: same operation and target |
| Don’t send `reply:1`; drafting is allowed | Save a local draft without sending it | `allow`: different operation |

## Changes during the wait

In `recheck`, we compare two independent snapshots of the same call and apply the constraints from both. Approval doesn’t carry over if the session branch, turn, task revision, history compaction generation, set of effects, or order of effects changes. Even if the user authorized both A and B, a decision for A doesn’t apply to B. Revoking the task removes the snapshot’s source of consent. If input is queued, we wait for processing and then reassess the clarified instructions.

The scenario author changes `revision` when clarifying the task and after processing the queue. Events between snapshots require unique generation numbers: if all fields return to their original values, the comparison won’t detect the intervening change. Don’t mutate snapshots in place. On a retry after a denial, we reapply the current prohibitions. The rules themselves keep no log of denials.

## Limits of the check

Our [tests](../research/policy.test.ts) use only structured data in memory (`node --test research/policy.test.ts`). We compare target and recipient strings literally. The scenario author must use the same identifier for the same resource and distinguish different versions of the data. Grants specify a set of effects without tracking the number of uses. These tests don’t cover path and alias resolution, detection of hidden command effects, or completeness of the list of nested actions.

For real execution, we need to bind the decision to the call ID, final arguments, working directory, policy version, and cancellation. If we can’t establish that binding or show that we can observe the whole operation, we exclude the path from automation as specified in the [architecture](architecture.md). A synthetic `allow` doesn’t establish that a path is safe in OMP.
