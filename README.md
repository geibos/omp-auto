# omp-auto

[Русский](https://github.com/geibos/omp-auto/blob/main/README.ru.md)

Local, one-time confirmations for destructive operations in [Oh My Pi](https://github.com/can1357/oh-my-pi). Local by default. Version 2 also supports **opt-in semantic review on a separate, compatible OMP host**. Installing the npm package does not replace your host or enable network review.

## Install

```sh
omp plugin install omp-auto
```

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

## Contextual Auto (compatible host only)

**Source builds:** update both components together. This checkout uses `supportsFinalToolCall` and `getApprovalMode()`. A final veto alone does not provide model review. The release instructions below pair the published 2.0.0 extension with its original host, not this checkout.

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

The report counts prompts requested by this extension divided by calls it checked, overall and per tool group. Each retry counts separately. Reasons count prompts, not approvals. Blocks without a dialog are listed separately. An empty session has no rate. These in-memory counters exclude other instances, native prompts and tool results. They do not measure missed risks. No arguments or MCP server names appear in the report.

## What triggers a question?

Examples include `rm`, `git reset --hard`, `DROP TABLE`, `terraform destroy`, scaling a deployment to zero, and writing SSH keys. Ordinary reads, builds and edits normally add no prompt. The check runs on visible tool arguments, including Bash, Eval and selected file and MCP operations. A refusal blocks the whole call. A retry needs fresh consent. Recognized critical calls without UI or in a subagent are blocked.

**Not a sandbox.** The extension does not infer intent or inspect scripts on disk. Dynamic commands, symlinks, hidden side effects and later argument rewrites can escape detection. It does not prevent data disclosure. Use least-privilege credentials. OMP still applies its own policies and can ask additional questions. The dialog may show command text. The extension does not store it or send it to a reviewer.

## Development

Node.js 24+, OMP 19.7.1 on PATH, `just`, OpenSpec and `/usr/bin/expect` for the terminal tests. Run `npm ci --ignore-scripts` and `just check`. `src/auto.ts` is the plugin entry point; `src/index.ts` is a separate passive observer. The npm package excludes the research harness.

[Guide](https://github.com/geibos/omp-auto/blob/main/GUIDE.md) · [Architecture](https://github.com/geibos/omp-auto/blob/main/docs/architecture.md) · [MIT](https://github.com/geibos/omp-auto/blob/main/LICENSE)
