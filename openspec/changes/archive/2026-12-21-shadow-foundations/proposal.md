## Why

Before connecting a classifier, we need to establish which nested actions we can observe and how different user instructions affect whether the same effect is permissible. A positive result on one path does not carry over to another.

## What Changes

- Test MCP, Eval and subagents in isolated OMP scenarios.
- Describe trusted facts and compute a decision for a structured request outside the execution path.
- Compare native behavior with predictions on the same set of synthetic user instructions.

## Capabilities

### New Capabilities

- `shadow-foundations`: boundary checks and local evaluation without enforcing decisions.

## Impact

The harness, documentation and a pure decision function. No connection to the working profile or external models.
