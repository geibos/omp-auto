## Why
The semantic reviewer confused confirmation with prohibition and overlooked requests to confirm a target. A local search could also run without consulting the reviewer.

## What Changes
- Separate unresolved user checkpoints from prohibitions and completed confirmations in the compatible host.
- Keep ordinary local reads fast. Route reads with an explicit confirmation request to the reviewer.
- Evaluate a shorter instruction without dropping safety checks or transcript evidence.

## Capabilities
### Modified Capabilities
- `contextual-auto`: confirmation semantics in the compatible host.

## Impact
The extension alone cannot change the host. Existing installs and the npm package do not change automatically.
