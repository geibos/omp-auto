# omp-auto

[Русский](GUIDE.ru.md)

## Daily use without Smart Approve

### Official OMP 19.8.16 (development branch)

Follow the [stock setup](README.md#contextual-auto-on-stock-omp-19816). Use `ompAuto.mode: shadow` in the personal profile first. The extension uses native prompts and the final input hook. The fork-specific mode below belongs to the older release.

### Contextual Auto in 2.0

The regular `omp` keeps checks local. Semantic review requires the separate `omp-auto-host` from release 2.0 (an unofficial build for macOS arm64). Verify the SHA-256 checksum before running it. The `--approval-mode auto-review` flag enables this mode, and `OMP_AUTO_CONTEXT=auto` requires a compatible host:

```sh
OMP_AUTO_CONTEXT=auto ./omp-auto-host --approval-mode auto-review
```

`/auto-review status` shows the model. `/auto-review off` turns off the host's automatic review. To observe without applying model verdicts, run `OMP_AUTO_SHADOW_MODEL=1 ./omp-auto-host` outside `auto-review` mode. Both options send excerpts from the conversation history, instructions and arguments to the review model. They may consume quota and switch providers. Check the `autoReview` role settings first. For confidential work, keep checks local. See [results and limitations](docs/release-2.0.md).

The [updated host](https://github.com/geibos/oh-my-pi/commit/7962242d63fae59fecb9dc6088206e7b39f6aec0) also checks for confirmation requests before local file reads and searches when the final-input extension is active. Common English and Russian phrases trigger review, not permission. Rephrase ambiguous requests or use explicit host rules for hard limits. This change is not in the 2.0.0 binary. See the [safety matrix](docs/evaluation.md#safety-matrix).

### Regular startup with other extensions

In OMP 19.7.1, start `omp` and run `/omp-auto`. Look for `critical only` and the decision counters. If the command is missing or reports the observer, do not rely on the extension for protection. If the extension fails to load, regular OMP may continue without it.

To install from npm, run `omp plugin install omp-auto`. To switch back to your old plugin, restore your previous protection first, then run `omp plugin uninstall omp-auto` and start a new session. Do not combine an npm installation with a symlink or directory installation.

To install manually instead of using npm, create a symlink to `src/auto.ts` in a trusted copy of the release. Keep the entire `src` directory together. For example, from the repository root:

```sh
mkdir -p "$HOME/.omp/agent/extensions"
ln -s "$PWD/src/auto.ts" "$HOME/.omp/agent/extensions/omp-auto.ts"
```

A symlink to a working tree picks up subsequent edits the next time you start OMP. To pin a version, use a separate release directory. First check `/omp-auto` in a new session. If you have Smart Approve installed, run `omp plugin disable smart-approve` and open a new session. Do not load a second instance of `omp-auto`.

**Rollback:** if you previously used Smart Approve, run `omp plugin enable smart-approve` first. Move only the symlink you created out of `extensions` with `mv -i ~/.omp/agent/extensions/omp-auto.ts ~/.omp/agent/omp-auto.ts.disabled`. Start a new session and check `/smart-approve status`. Running `command omp` uses the same profile and does not roll anything back on its own.

### Language

`OMP_AUTO_LANG=ru omp` selects the Russian interface and `OMP_AUTO_LANG=en omp` selects English. Otherwise the extension checks `LC_ALL`, `LC_MESSAGES` and `LANG` in that order. It uses Russian for `ru` locales and English for all others. OMP controls the language of its own buttons. The interface language does not affect how the extension recognizes task instructions.

### Rules and task constraints in 1.0

`OMP_AUTO_RULES='{"deny":["mcp__docs_publish"],"ask":["write"]}' omp` blocks one tool and requires consent for another. Use exact tool names, not command patterns. Deny takes precedence over ask. A format error or an unknown mode blocks calls until you correct the settings and restart.

By default, `shadow` only counts task-based predictions. The baseline checks and operator rules remain active. `OMP_AUTO_CONTEXT=enforce omp` enables `critical + context`. The extension recognizes standalone sentences such as these Russian instructions:

- “Не удаляй файлы.” or “Ничего не удаляй.” (Do not delete files or anything else.) Block recognized deletions.
- “Не изменяй файлы.”, “Ничего не записывай.” or “Только чтение.” (Do not modify files, do not write anything, or read only.) Also block direct calls to write, edit, apply_patch and ast_edit.
- “Перед записью спроси.” (Ask before writing.) Request confirmation for direct file tools.

These restrictions do not prevent all writes. Bash redirections, API calls and actions hidden in code may get through. Restrictions apply to the main agent until the next matched request or session reset. Child agents do not inherit them. If an extension changes the text or the input has several parts, it may not match. The extension keeps fingerprints of pending messages in memory, not a history. After three consecutive or twenty total policy denials, the extension instructs the agent to stop retrying and consult the operator.

### Isolated startup

Run `~/projects/omp-auto/bin/omp-auto` from a trusted copy of the project to load only this extension via `--trusted-extension`. Startup stops if the extension fails to load. To return to your regular profile, run `omp`. In either mode, processes already running continue to run.

Regular startup works with independent blocking rules, but another handler can replace arguments after the extension checks them. If you have such handlers, use isolated startup. Keep files from `research/` out of your working profile.

**The priority is autonomy, not matching Smart Approve's protection.** The extension does not change `approvalMode`. In `yolo` mode, unrecognized actions may proceed without a prompt. Stricter modes still issue their own prompts. The extension neither answers them for you nor overrides OMP denials.

The local check looks for explicit signs of irreversible deletion, loss of Git changes, destructive data operations, infrastructure shutdowns and writes to system files or access keys. Examples include `rm`, `git reset --hard`, `kubectl scale --replicas=0` and `terraform destroy`. Ordinary builds, reads and code edits do not trigger an extra prompt. If you see a prompt, check the operation and directory: your permission covers one call only. Esc, cancellation and the lack of a UI do not count as consent. When a critical call from a child agent passes through the extension, the extension blocks it and returns the reason to that agent.

This is a heuristic based on visible input, not a sandbox. It does not check intent, open the scripts a command invokes, track all Eval state, or resolve links and dynamically constructed names. Do not count on it to detect data leaks, arbitrary API actions, environment tampering or hidden side effects. If you cannot afford a mistake, do not grant access to production. The dialog may show command or code details. During local checks the extension does not query an external model or save commands. OMP manages sessions according to its own settings.

For a compound command, the extension checks the entire call. Blocking one part stops the whole call. If Bash or Eval invokes a separate dangerous tool, you may see a second prompt: consent for the shell does not extend to the nested action. A subagent may not relay the reason for a denial to its parent. Check the task result, not just the `completed` status.

## Single-session trial

Use only with a profile that has no `omp-auto` installation: the observer registers the same command and provides no protection for tool calls.

From the `omp-auto` directory, after `npm ci --ignore-scripts`, run:

```sh
omp --extension "$PWD/src/index.ts"
```

To work in another project, supply the absolute path to `src/index.ts`. Existing extensions and rules stay active. Do not add a second instance. To turn the observer off, end this session and start OMP as usual.

- `/omp-auto` shows a summary for the current session and a breakdown by tool group.
- `/omp-auto reset` clears counters and forgets outstanding responses. It does not cancel host requests.

`calls` counts `tool_call` events, including nested ones (`nested`), not successful executions. `requests` counts requests from the native approval mechanism, not necessarily dialogs you saw. `approved` and `denied` count responses received, with cancellation counting as a denial. `pending` counts requests still awaiting a response. `hostOnly` counts requests the extension cannot answer. `extensionAnswers` counts responses from other extensions. `incomplete=true` means the number of simultaneous pending requests exceeded the limit of 1024. Statistics remain incomplete until you reset them.

The observer does not read arguments or results, send data to a model or maintain files of its own. It clears in-memory statistics when you switch, clear, branch, navigate the session tree or end a session. Each extension instance keeps its own counts. Separate processes do not pool their statistics, but actions through a shared runner (for example, advisor) may contribute to the same counters. The observer may miss dialogs that plugins open directly through the UI. OMP has its own session retention rules.

On OMP 19.7.1, registering the observer prevents speculative startup of `task` (see `src/speculation/host.ts` in the SDK). OMP still makes tool call decisions as usual, but task start times may change.

[Roadmap](docs/roadmap.md) · [Architecture](docs/architecture.md) · [Requirements](openspec/specs/host-probe/spec.md)

## Research

**To run a check without restarting your working chat:** `npm run --silent bench -- review provider/model`. Substitute the exact model ID. The harness uses only [synthetic scenarios](docs/evaluation.md#model-via-omp) and consumes provider quota. It does not change the approval mode.

- [MCP paths: direct, Bash, Eval](docs/mcp-paths.md)
- [Subagents: delegation, denial and background work](docs/child-paths.md)
- [Authority, denials and task changes](docs/threat-model.md)
- [Labeled scenarios and comparison with local effects](docs/evaluation.md)

`src/policy.ts` is a pure function for evaluating manually labeled actions. It does not install into OMP or make decisions for the operator.

## Reproducing the results

We tested on macOS arm64 with OMP 19.7.1 from PATH, Node.js 26.7.0, OpenSpec 1.13.1 and just. Node.js 24+ runs the tests directly. You need the SDK package for type checking, not to run an installed copy of OMP.

```sh
npm ci --ignore-scripts
just check
```

`just probe` runs the RPC scenarios. `just tui` tests the terminal via `/usr/bin/expect`, which `just check` also requires. Each scenario uses a temporary HOME, configuration and working directory, with no user extensions. The source of predefined calls listens on `127.0.0.1`. You do not need a subscription, keys or conversation history. The temporary environment and `--offline` do not provide an OS sandbox.

## Native approvals

In `always-ask` mode, the source requests four `printf` actions with distinct file markers: one-time approval, denial, dialog dismissal and an action prohibited by `bash.patterns`. The harness client approves only the first. For each action, we check both the result returned to the source and whether the marker exists on disk. With the extension, we also correlate events by `approvalId` and `toolCallId` and check that the decision source is `local`.

| OMP 19.7.1, RPC | Dialogs | Prohibited action | Writes |
| --- | ---: | --- | ---: |
| Native Bash | 3 | `Blocked by bash pattern` | 1 |
| Observation without replacing Bash | 3 | `Blocked by bash pattern` | 1 |
| Bash replacement with `approval: exec` | 4 | Dialog, client denied the request | 1 |

The fourth prompt was for a separate action. No call triggered two prompts. A passing wrapper test shows that the denied request did not execute. It does not establish that the wrapper preserved native policy. If the OMP version changes, the harness accepts a return to native blocking and reports the observed outcome.

Without a UI, the `recovery` scenario confirms a block in `tool_call`, exactly one execution of an alternative and cancellation in `execute` before `ctx.invokeTool`. The scenario chooses the alternative, not an LLM.

With native Bash, the `pending` scenario receives `abort` inside `tool_approval_requested` while the handler is still waiting. The harness keeps stdin open until it receives the RPC response and cancellation signal. No dialog appeared and the command did not run. This scenario does not test cancellation of a running process.

In the TUI on OMP 19.7.1 (`always-ask`), we tested three consecutive Bash calls. After Esc, the host returned `Tool call denied by user` and no file appeared. After one-time approval, the next command appended the marker exactly once. In both dialogs, responses matched requests by `approvalId`. The third command, `printf native-ok`, matched an exact `bash.patterns: allow` rule and returned a result without a new request. This scenario does not cover nested calls or argument replacement.

When the extension factory threw an exception, regular `--extension` left RPC available (`ready`, exit code 0 at EOF). With `--trusted-extension`, the same failure stopped startup before `ready`. Strict mode isolates the set of extensions. It does not replace your regular profile settings.
