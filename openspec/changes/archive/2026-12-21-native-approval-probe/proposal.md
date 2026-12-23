## Why

Autonomous mode needs to distinguish the host's native prompt from a second prompt by an extension. We use TypeScript, with no additional ABI or Rust build.

## What Changes

- Preserve the original harness scenarios in TypeScript and test real interactive RPC without an external model.
- Compare the unmodified host, an observer and a Bash replacement on the same set of calls.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `host-probe`: test the native dialog and Bash rules.

## Impact

Local harness only. Do not install the plugin or change the profile.
