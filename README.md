# omp-auto

[Русский](https://github.com/geibos/omp-auto/blob/main/README.ru.md)

**One-time tool approvals for [Oh My Pi](https://github.com/can1357/oh-my-pi), with optional AI review.** Version 3 runs on stock OMP 19.9.0. No fork required.

- **Local by default.** The plugin adds no prompt for `git status` but asks before `git reset --hard`. It checks visible tool arguments and can miss actions inside scripts. OMP still enforces its own permissions.
- **Opt-in auto-approval.** Try `shadow` to count decisions without applying them. In `auto`, a model can approve or deny eligible requests for one call. Both modes can send tool arguments and conversation excerpts to your review provider.

**Choosing between plugins?** [Smart Approve 5.0.0](https://github.com/mentalfl0w/smart-approve/blob/369fda7b6cf92c01592470c94b9a79be9a7f8b4b/README.md) supports both Pi and OMP and can remember grants for eligible operations. Choose `omp-auto` if you use OMP and want each approval to expire after one call.

## Install

```sh
omp plugin install omp-auto
omp plugin list
```

Check the loaded version with `/omp-auto`. Version 3.4.0 supports approval IDs on OMP 19.9.2. If you still use 2.0.0, model review requires its separate host.

Or use the OMP marketplace instead:

```sh
omp plugin marketplace add geibos/omp-auto
omp plugin discover geibos
omp plugin install omp-auto@geibos
```

Start a new `omp` session and run `/omp-auto`. Look for `critical only` and the decision counters. If the command is missing, do not assume the extension is active. Use one installation only: move any previous manual `omp-auto.ts` link outside the extensions directory before starting the new session.

```sh
omp plugin upgrade omp-auto@geibos
# To remove instead:
omp plugin uninstall omp-auto@geibos
```

Restart after changing plugins. If replacing another approval extension, verify your replacement before disabling the old one. Restore the previous protection before uninstalling, especially with `yolo`.

For npm installs, use `omp plugin upgrade omp-auto` or `omp plugin uninstall omp-auto` instead of the marketplace commands above.

## Contextual Auto on stock OMP

Check the loaded version in `/omp-auto` after installation. Start with `shadow` to observe decisions without answering prompts. Set `ompAuto.mode` to `auto` to enforce them. Merge this example into your **personal** OMP `config.yml` or `config.yaml`, not a project configuration. Use a reviewer you have authorized.

```yaml
ompAuto:
  mode: shadow
modelRoles:
  autoReview: openai-codex/gpt-6.1-terra:low
retry:
  fallbackChains:
    autoReview: []
```

```sh
omp --approval-mode always-ask --trusted-extension /absolute/path/to/omp-auto/src/auto.ts
```

Use the normal OMP modes, **not** `--approval-mode auto-review`. Unset the old fork's semantic environment flags. Neither a project setting nor an environment flag alone enables network review. `/omp-auto` shows the effective mode, model chain, switches and counters. Remove `ompAuto.mode` and restart to return to local checks. The host still controls its own prompts.

- The reviewer answers eligible mode prompts once, never for a session. Explicit policies, restricted folders, provider checks and ACP prompts stay with the host. OMP 19.9.2 links a final call to its approval by `approvalId`. A matching human answer can satisfy a local checkpoint once. The final veto still applies, even in `yolo`. Older hosts can ask twice.
- A missing or ambiguous decision needs a person. Without a UI or a verified main-session request the extension cannot grant consent. Stock OMP does not let extensions answer headless prompts. The extension cannot cover actions outside OMP’s hooks.
- A reviewer receives effective arguments, working directory, verified user text and selected recent evidence. The extension skips masked, oversized and recognizable credential-bearing inputs. Other private text can remain. Only use review and shadow with trusted providers.
- Exact operator text may include a slash or accompany an image. The reviewer receives the caption, not image bytes. Selected answers and notes from completed built-in `ask` forms can be sent to the reviewer. Cancelled and timed-out forms do not establish consent.
- A task child linked to the same live artifact manager can request review against its parent’s operator evidence. The assignment itself grants nothing. A new parent input revokes that link. Unlinked workers, ambiguous requests without a UI and host-owned denials stay blocked.
- During a child's read-only phase, an ordinary local source read can skip another model call only if the reviewer explicitly confirmed workspace-wide source inspection for this task. The shortcut ends at any non-read proposal or compaction. File identity, session, directory, operator text and built-in tool provenance are checked again. Links, sensitive names, remote paths and narrower scopes keep review. The per-turn cache stores formatted operator rows, not decisions.
- Under `ompAuto.context` in your personal config, set `userChars`, `actionChars` and `evidenceChars` to positive integers. Defaults: 12,000 / 12,000 / 4,000 UTF-16 units. Maximums: 240,000 / 80,000 / 40,000. Larger limits can send more private text and cost more. Below 100,000 tokens, limits scale down with the smallest reviewer window, including fallbacks. An unknown window caps them at the defaults. `/omp-auto` shows effective limits. `overflow` means an action or required evidence did not fit; review needs a person. Instructions before a gap may restrict but never authorize actions. Registered MCP names clarify help, not consent.
- After restarting an interactive session, send a fresh instruction. The reviewer can verify earlier messages against private fingerprints in the operator profile and recover restrictions, not permission. It never trusts a summary as your answer. When history is long, it packs earlier constraints in order without clipping unfamiliar instructions.
- `/omp-auto` shows handoff counts and the last cause, model route and elapsed time. The session journal records `omp-auto:handoff` without tool arguments or model replies. A handoff is not proof of a click.
- In an unrestricted main session, built-in `wait`, `todo view` and native `todo` progress (`init` without open tasks, `append`, `start`, `done`) can skip model review. Deletion, external updates and possible user restrictions still go to review. A new request cancels stale dispatch instead of asking again.
- Asking for PR status requests a lookup, not permission to comment or merge. The reviewer checks the whole command, including chained actions and restrictions on network access.
- An identical retry after an explicit prohibition can be stopped without a second review. New input (even the same text), session changes and the end of the run invalidate these stops. The extension never remembers an approval for reuse.
- A short risk check precedes full assessment. If high risk is denied solely because authority is unknown, the same model may reassess once within the remaining deadline. A conflict asks a person, never allows automatically. Prohibitions, confirmation requests, injection, critical risk and low authorization are final.
- Review follows the operator's `providers.cacheRetention` setting. Set it to `none` to disable cache affinity. Supported providers can reuse a prompt prefix within a session and reviewer route. The full action is sent every time. `/omp-auto` reports provider cache reads in tokens when available; local row reuse is a separate counter.
- If `modelRoles.autoReview` is absent, the configured `tiny` role is used. With no fallback list the `tiny` role is the backup. `[]` disables backups. A nonempty list names the backups in order; `@default` selects the operator’s default chat role. `autoReview.appendDefaultModel: true` adds it last unless the list is empty. Use exact provider/model IDs. `autoReview.timeoutMs` defaults to 15,000 and is capped at 25,000. A transport failure can switch models; a decision cannot.

### Reference fork

These settings are for the separate extension-only reference host. They do not activate review on stock OMP.

Load the extension once and select its exact absolute entry path in your personal OMP config. Use a trusted, operator-controlled location, not a project checkout that others can modify. The setting selects an already loaded extension; it does not install it.

```yaml
autoReview:
  extension: /absolute/path/to/omp-auto/src/auto.ts
```

For an npm install in the default profile, `printf '%s\n' "$HOME/.omp/plugins/node_modules/omp-auto/src/auto.ts"` prints the path to put in the config. For linked packages, use the loaded path under `node_modules`, not the symlink target.

Start OMP in `auto-review` mode. Check `/auto-review status`: `Review policy:` shows the configured path **even if loading failed**. `Reviewer:` must name a model, not `unavailable`. Check the completed review count in `/omp-auto` after an eligible call. The current source host has no built-in policy. Without an active policy, reviewed calls require a person and are refused without a UI. Shadow mode never grants permission.

### Published 2.0.0 pair

Download the separate macOS arm64 host from the [release](https://github.com/geibos/omp-auto/releases/tag/v2.0.0). Check the published checksum and provenance before running. It is an unofficial fork, not a signed Apple distribution. The regular `omp` remains installed.

```sh
OMP_AUTO_CONTEXT=auto ./omp-auto-host --approval-mode auto-review
```

Check `/omp-auto` for `Final-input veto active` and `/auto-review status` for the reviewer. The mode flag selects the native reviewer; the environment variable requires a compatible host. Use `/auto-review off` to leave native review. Explicit denials and required human decisions still apply. Reviewed tasks stay attached to their parent. To observe without enabling model decisions, start the compatible host with `OMP_AUTO_SHADOW_MODEL=1` in a non-auto mode. Shadow evaluates eligible write/exec actions reaching dispatch, one at a time; busy calls are counted, not queued. Its verdicts cannot authorize or stop a call.

**Privacy and cost:** both semantic modes send conversation excerpts, instructions and action arguments to an OMP reviewer. Review the `autoReview` model role, fallback providers and access policies first. Named secrets are masked; arbitrary sensitive text may remain. Use local-only mode for confidential data. The reviewer can make mistakes. A failure or timeout hands enforcement back to a person or refuses when no UI is available.

## Language

Use `OMP_AUTO_LANG=en omp` or `OMP_AUTO_LANG=ru omp` to override the interface language. Otherwise the extension checks `LC_ALL`, `LC_MESSAGES`, then `LANG`. Russian locales use Russian; other locales default to English. OMP controls its own buttons. Both English and Russian task restrictions work in either language.

## Local rules and task context

```sh
OMP_AUTO_RULES='{"deny":["mcp__docs_publish"],"ask":["write"]}' omp
OMP_AUTO_CONTEXT=enforce omp
```

Rules match exact tool names, not shell commands. They apply independently of task context. Deny wins over ask, and neither can relax OMP. Unknown tools never match. Invalid JSON, invalid rule shapes or an invalid context mode block tool calls in this instance. Correct the settings and start a fresh session.

`OMP_AUTO_CONTEXT=shadow` (default) counts predictions only; critical checks and explicit operator rules remain active. `enforce` (`critical + context`) also applies these **standalone sentences** in the current main-agent request:

| Instruction | Extra restriction |
| --- | --- |
| `Do not delete files.` | Block recognized file deletion, including in compound Bash or Eval calls. |
| `Do not write files.` or `Do not modify files.` or `Read only.` | Also block direct `write`, `edit`, `apply_patch` and `ast_edit`. |
| `Ask before writing.` | Ask on those direct file tools. |

These phrases are **not** a general read-only mode. They do not prevent shell redirections, arbitrary API calls or writes hidden in code. Quoted examples on separate lines may also match. Only a matched, delivered interactive/RPC prompt or a single final CLI prompt argument updates the restrictions. They are not inherited by child agents, recovered from history or transferred across session resets. Transformed or multi-part prompts may not match. Restate constraints after switching sessions. The extension keeps short-lived input fingerprints, not prompt text. After three consecutive or twenty total policy refusals it asks the agent to stop retrying and consult the operator. It never grants a fallback permission.

## Reading `/omp-auto`

The extension prompt rate counts its own dialogs per final check, not OMP's native prompts. Each retry counts separately. An empty session has no rate. The report separates model verdicts, repeated stops, native answers by source and tool results after a final pass. A permit without a matching result does not count as success. Pending and unknown outcomes include unfinished operations. Counts are session-local and do not prove external effects or measure missed risks. No arguments or MCP server names appear in the report.

## What triggers a question?

Examples include `rm`, `git reset --hard`, `DROP TABLE`, `terraform destroy`, scaling a deployment to zero, and writing SSH keys. Ordinary reads, builds and edits normally add no prompt. The check runs on visible tool arguments, including Bash, Eval and selected file and MCP operations. A refusal blocks the whole call. A retry needs fresh consent. Recognized critical calls without UI or in a subagent are blocked.

**Not a sandbox.** Local checks do not infer intent or inspect scripts on disk. Dynamic commands, symlinks, hidden side effects and later argument rewrites can escape detection. The extension does not prevent data disclosure. Use least-privilege credentials. OMP still applies its own policies and can ask additional questions. The dialog may show command text. Local-only mode does not send it to a reviewer.

## Development

Node.js 24+, OMP 19.9.0 on PATH, `just`, OpenSpec and `/usr/bin/expect` for the terminal tests. Run `npm ci --ignore-scripts` and `just check`. `OMP_AUTO_STOCK_HOST=/absolute/path/to/omp node --test research/stock.test.ts` tests model review with loopback responses. Set `OMP_AUTO_TEST_PACKAGE` to the extracted package directory to include the installed plugin. `src/auto.ts` is the plugin entry point; `src/index.ts` is a separate passive observer. The npm package excludes the research harness.

Thanks to [Smart Approve](https://github.com/mentalfl0w/smart-approve) for its work on consent, history selection and review validation. See [third-party notices](THIRD-PARTY-NOTICES.txt).

[Guide](https://github.com/geibos/omp-auto/blob/main/GUIDE.md) · [Architecture](https://github.com/geibos/omp-auto/blob/main/docs/architecture.md) · [MIT](https://github.com/geibos/omp-auto/blob/main/LICENSE)
