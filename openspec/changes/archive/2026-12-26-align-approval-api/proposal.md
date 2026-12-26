## Why

Private API names couple the extension to a single host and obscure what a final veto alone guarantees.

## What Changes

- **BREAKING**: update the compatible host and extension together to use the interfaces proposed in #23878 and #23883.
- Keep local checks on stock OMP. Do not treat final veto support as model review or operator consent.

## Capabilities

### Modified Capabilities

- contextual-auto: distinguish approval capabilities and effective mode.

## Impact

Extension startup, status and the compatible host API. No policy or provider changes.
