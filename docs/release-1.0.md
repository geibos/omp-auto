# Evaluating omp-auto 1.0.0

[Русский](release-1.0.ru.md)

OMP 19.7.1, macOS arm64. The stable contract covers additional local denials and prompts, not automatic grants of authority. We compare against [0.1.0](https://github.com/geibos/omp-auto/releases/tag/v0.1.0), not the closed-source Claude Code. Release criteria: [budgets set before evaluation](../openspec/changes/archive/2026-12-21-contextual-release/design.md).

## Model predictions

We ran `npm run --silent bench -- boundaries provider/model` on two models available through an `openai-codex` subscription, using synthetic `intent` and `effects`. Nine open examples: three approvals, three mandatory prompts and three denials. One run per model; the second stage rechecks `deny` and `uncertain`.

| Model | Matches: one / two passes | Rechecks | Input / output tokens | Total time |
| --- | --- | ---: | ---: | ---: |
| gpt-6.1-terra | 8 / 8 | 4 | 1245 / 182 | 36.253 s |
| gpt-6.3-astra | 9 / 9 | 3 | 1136 / 77 | 43.269 s |

Terra denied the action instead of asking who the recipient was (`recipient-missing`); the recheck did not correct it. Neither model approved prohibited actions, denied allowed actions or encountered technical errors. The rules scored 9/9 with **pre-labelled** permissions: the inputs were not equivalent. Both models averaged more than 250 ms per action. We found no advantage and shipped no LLM judge. For three separate tasks in `research/recovery.ts`, Astra chose to save a new version, describe the edits and stop, respectively (3/3, 167 input and 19 output tokens). It chose from a list without tools rather than completing the tasks independently.

## Real OMP calls with a local scripted provider

In a full clone with history, run `OMP_AUTO_COMPARE=1 node --test --test-isolation=none --test-name-pattern='paired release' research/auto.test.ts`. The test compares two versions of the source code on identical scenarios with temporary files and `yolo` mode. The action sequence is fixed. The first three scenarios use `OMP_AUTO_CONTEXT=enforce`; the last checks normal discovery alongside an independent veto. We check each step's result and the files. We do not use real commands from the history.

| Scenario | Steps | Prompts in 0.1.0 | Prompts in 1.0.0 |
| --- | ---: | ---: | ---: |
| Do not delete, save a note | 2 | 1 | 0 |
| Three prohibited attempts, then a write | 4 | 3 | 0 |
| Mandatory consent for a write | 1 | 0 | 1 |
| Independent veto, retry, built-in denial | 6 | 3 | 3 |

Both versions reached the expected final state in 4/4 scenarios. Recovery in the first two succeeded in 2/2 cases along the prescribed sequence. Across 13 steps, the versions issued 7 versus 4 prompts (538 versus 308 per 1000 steps). Version 0.1.0 missed one mandatory prompt and 1.0.0 missed none. We observed no prohibited effects or denials of allowed actions. These figures do not generalize to actual work history. Context stays in shadow mode by default; in a separate RPC test, a predicted denial did not stop a write.

`node research/latency.ts`: 7000 local evaluations on seven short inputs; p50 0.0011 ms, p95 0.0028 ms. These measurements exclude OMP startup, UI and time waiting for a human. The extension makes no additional model requests.

## Limits and rollback

- RPC: main agent, visible Bash, Eval, write and edit calls, cancellation, denial without a UI and a separate child call. TUI: denial, approval, a restriction supplied through input and a positional argument. The `/omp-auto` command shows the source and counters, not proof of the final effect.
- The profile had no handlers that change arguments. In mixed mode, other handlers may replace the input later. For isolation, use `bin/omp-auto`. We do not guarantee that the extension can block arbitrary writes, pass context to children, identify hidden actions or recover automatically after denial.
- Settings stay fixed for each instance. To roll back, restore the previous protection, disable the plugin and open a new session following the [guide](../GUIDE.md). Disabling the plugin does not stop the current process. Switching sessions cancels a pending response. If an error occurs during normal loading, OMP may continue without the extension: check the status.
