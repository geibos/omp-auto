# Proposal

## Why

Before designing a classifier, we need to show that an OMP extension can stop a specific action, return the reason to the agent and let the task continue. This requires neither cloud models nor access to working data.

## What Changes

- Test the event contract in an isolated OMP process using native RPC and a temporary directory.
- Test loading Rust/WASM through a minimal extension adapter without a separate decision process.
- Document the limits of host responsibility, the risk of duplicate prompts and the criteria for the next stage.

## Capabilities

### New Capabilities

- `host-probe`: a reproducible test of denial, continuation and cancellation of a call before execution.

### Modified Capabilities

None.

## Impact

Research harness only. It does not change OMP settings, install a plugin or inherit permissions from other plugins. Real policies and action classification fall outside the scope of this change.
