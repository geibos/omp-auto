# omp-auto

Local, one-time confirmations for destructive operations in [Oh My Pi](https://github.com/can1357/oh-my-pi). No extra model calls. Tested with OMP 19.7.1 on macOS arm64.

## Install from the OMP marketplace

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

## Reading `/omp-auto`

The report counts prompts requested by this extension divided by calls it checked, overall and per tool group. Each retry counts separately. Reasons count prompts, not approvals. Blocks without a dialog are listed separately. An empty session has no rate. These in-memory counters exclude other instances, native prompts and tool results. They do not measure missed risks. No arguments or MCP server names appear in the report.

## What triggers a question?

Examples include `rm`, `git reset --hard`, `DROP TABLE`, `terraform destroy`, scaling a deployment to zero, and writing SSH keys. Ordinary reads, builds and edits normally add no prompt. The check runs on visible tool arguments, including Bash, Eval and selected file and MCP operations. A refusal blocks the whole call. A retry needs fresh consent. Recognized critical calls without UI or in a subagent are blocked.

**Not a sandbox.** The extension does not infer intent or inspect scripts on disk. Dynamic commands, symlinks, hidden side effects and later argument rewrites can escape detection. It does not prevent data disclosure. Use least-privilege credentials. OMP still applies its own policies and can ask additional questions. The dialog may show command text. The extension does not store it or send it to a reviewer.

## Development

Node.js 24+, OMP 19.7.1 on PATH, `just`, OpenSpec and `/usr/bin/expect` for the terminal tests. Run `npm ci --ignore-scripts` and `just check`. `src/auto.ts` is the plugin entry point; `src/index.ts` is a separate passive observer. The npm package excludes the research harness.

[Russian guide](https://github.com/geibos/omp-auto/blob/main/GUIDE.ru.md) · [Architecture](https://github.com/geibos/omp-auto/blob/main/docs/architecture.md) · [MIT](https://github.com/geibos/omp-auto/blob/main/LICENSE)
