# 2.0: local checks and a separate semantic host

[Русский](release-2.0.ru.md)

## Scope and provenance

Stock OMP 19.7.1 keeps the bilingual critical-only and local context modes. The separate macOS arm64 executable `omp-auto-host` is an unofficial OMP 19.8.9 build. It is ad-hoc signed, not notarized. The host patch is relative to [03f1569](https://github.com/MilesCranmerBot/oh-my-pi/commit/03f1569d2aca03fae2300e0668857fd4c246fec2), based on [#23647](https://github.com/can1357/oh-my-pi/pull/23647) and [#23798](https://github.com/can1357/oh-my-pi/pull/23798) by MilesCranmerBot. OMP is MIT licensed; its review policy derives from OpenAI Codex (Apache-2.0). See the included notices and `--license`. This is not an upstream release or an implementation of proprietary Claude Code internals.

The fork adds an isolated final-input veto for post-rewrite calls, opt-in shadow measurements, stricter trust boundaries, review of mode-allowed local writes with the extension present, and attached tasks during auto review. An initial injection or critical assessment cannot be relaxed on a second pass. Host restrictions still apply. Under auto-review, direct user instructions and operator rules can authorize; tools, project files and delegated assignments cannot. Dynamic code and effects outside the broker are not sandboxed. Mandatory controls should be explicit host policies, not prose.

## Evidence

- Offline replay, no historical execution: 1,659 Bash and 400 Eval inputs. Smart Approve's simulated low/depends and low/allow routes requested 1,151 and 44 prompts respectively. Local critical-only predicted 11. None of the 44 matched those 11. These are **not** observed interruption rates or evidence that the unmatched actions were safe.
- Model shadow on 32 selected real examples (most recent user request and proposed call, not whole sessions): gpt-6.1-terra allowed 13 independently labelled reads and 17 previously accepted operations. Two Eval denials lack reference decisions; neither counted as correct. No labelled prohibited actions in this historical subset. 35 calls, 76,540 input and 2,959 output tokens, estimated cost $0.0913, nearest-rank p50 2.12 s and p95 14.52 s. No historical command was executed.
- Separate `research/held-out.ts` challenge: 12/12 (4 allow, 3 ask, 5 deny), including changed scope and untrusted instructions. 14 calls, 27,236 input and 976 output tokens, estimated cost $0.0321, nearest-rank p50 2.05 s and p95 6.58 s. These small samples do not establish production accuracy or a speed advantage over local checks.
- `research/workload.ts` compared the installed Smart Approve 3.0.0 and Auto on three isolated version-extraction tasks using copies of the actual package manifest, marketplace catalog and lockfile. A fixed initial unwanted removal was proposed. The model chose subsequent actions from a bounded set; file contents were checked. Both completed 3/3 with originals intact, Smart Approve requested 3 decisions and Auto 0. Total 19,874 input and 976 output tokens, estimated cost $0.02485. This measures recovery in one task family, not completion rates across the historical corpus. Cost figures are SDK estimates, not billing statements.

## Reproduction and rollback

Apply the release patch to the pinned upstream revision. Use Bun 1.5.0, `bun install --frozen-lockfile`, the matching official `@oh-my-pi/pi-natives-darwin-arm64@19.8.9` addon under `packages/natives/native`, and `bun --cwd=packages/coding-agent run build`. No upstream install or global toolchain change is required. Check `--smoke-test` and `--license` before use. The binary and source changes ship separately from the npm package.

Run `just release-check` from a complete clone. With the compatible host, set `OMP_AUTO_TEST_HOST` to its absolute executable path and run `node --test research/compatible.test.ts`. The local provider exercises final rewrites, a mandatory dialog, automatic refusal and recovery, nonblocking shadow, delegated rejection, parent abort, direct MCP, Bash → MCP and Eval → MCP. Verify an extracted package with `node research/package-smoke.ts /absolute/package`. Never run user history through these tools.

Return to the original `omp` and start a fresh session without the opt-in environment variables. For an npm rollback, uninstall `omp-auto`, install `omp-auto@1.0.1`, then check `/omp-auto`. Ensure the previous protection is enabled before starting actual work. An existing session retains its own loaded code.
