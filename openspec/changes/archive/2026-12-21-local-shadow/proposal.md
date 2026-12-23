## Why

Replaying historical data does not measure actual approval requests in OMP. We need a passive way to collect baseline counts without changing decisions or sending data.

## What Changes

- A local extension counts events and displays a summary on request.
- A separate harness tests the classification protocol without an external model.

## Capabilities

### New Capabilities

- `local-shadow`: observe OMP requests without decision-making authority.

## Impact

Explicit loading for one session only, with no automatic installation or profile changes.
