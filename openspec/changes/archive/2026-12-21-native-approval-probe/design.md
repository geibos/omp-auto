## Context

OMP only. We use types from the published SDK 19.7.1 and load the adapter directly as TypeScript. We remove the experimental Rust/WASM module and do not copy the Bash implementation.

## Goals / Non-Goals

Trace a real model call through RPC. Do not grant consent on behalf of a real user. The test client answers requests only in the temporary profile it creates. The TUI requires a separate experiment.

## Decisions

Use a fixed source on loopback, the same environment and the same arguments in all variants. Compare the result in the next model request with the dialog, events and effect. Any discrepancy in how an integration enforces a denial rules it out for execution control.

## Risks / Trade-offs

SDK types do not guarantee that the wrapper inherits native policy. Running without a UI under `--no-ui` cannot rule out a second dialog. Never answer real mandatory prompts automatically.
