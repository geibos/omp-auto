## Why

Replacing Bash failed to preserve the `bash.patterns` denial. We need to test the available control points with the native tool and check that RPC results match what the user sees.

## What Changes

- Compare handler order and how the host enforces a denial after input changes.
- Test cancellation before the native dialog appears and a failure to load a required extension.
- Test the real TUI in a pseudoterminal.

## Capabilities

### Modified Capabilities

- `host-probe`: interactions between native Bash, multiple extensions and interfaces.

## Impact

Isolated harness only. The working profile stays untouched.
