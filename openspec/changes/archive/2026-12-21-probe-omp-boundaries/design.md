# Design

## Context

The goal is a standalone plugin for OMP only. The published rules for Claude Code Auto serve as a reference, not a dependency. The first risk concerns where to control an action: receiving an event does not guarantee that an extension can block execution.

## Goals / Non-Goals

Test real Bash through OMP and assess whether we can port the synchronous check to Rust. Do not implement a classifier, a custom tool queue or a replacement for host permissions. Do not present this harness as protection for a working environment.

## Decisions

1. Use a real OMP process with its RPC, event interface and Bash. A scripted provider on loopback controls only the order of fixed, harmless actions. Verify denial by checking the result the provider receives and the absence of any effect.
2. JS loads an isolated Rust/WASM instance with no imports. Only numeric features for the test decision pass between them. The module uses no pointers, network access or background processes. This tests feasibility and does not define the final ABI.
3. A separate binary service would require lifecycle management and a protocol. Node-API would require platform-specific builds. Pure JS provides a baseline alternative if porting to Rust offers no benefit.

## Risks / Trade-offs

Cancelling before execution and interrupting an external action already in progress are different capabilities. RPC without a UI tells us nothing about duplicate TUI dialogs. Disabling extension discovery does not create a sandbox. The temporary profile must not receive secrets from the working environment. If a check fails, the harness exits with an error rather than reporting success.

## Migration Plan

Run the harness only on explicit invocation. Do not register the extension through the global profile. Remove temporary state after the run.
