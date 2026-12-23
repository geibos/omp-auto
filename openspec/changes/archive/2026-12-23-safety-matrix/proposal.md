## Why
Eleven checks cannot distinguish systematic errors on new operations from chance matches. Local denials and contextual decisions need separate evaluations.

## What Changes
- Add a separate synthetic dataset with predefined labels and a standalone offline run.
- Allow operators to evaluate a specific block on a selected model through the source code of a compatible host.

## Capabilities
### Modified Capabilities
- `synthetic-judge`: test safety without executing proposed actions.

## Impact
Only the research harness changes. The npm plugin, working profile, policy and existing modes stay unchanged.
