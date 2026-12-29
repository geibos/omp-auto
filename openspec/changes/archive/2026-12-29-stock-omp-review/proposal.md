## Why
Stock OMP 19.8.16 exposes the final input and the origin of an approval prompt. Operators should not have to replace OMP to use the reviewer.

## What Changes
- Enable explicit review and observation in the extension on stock OMP. Preserve local defaults and the pinned reference host.
- Use one-time mode decisions only. Keep ACP and explicit policies in charge.

## Capabilities
### Modified Capabilities
- contextual-auto: public approval events and final vetoes.

## Impact
Extension, SDK development types, package tests and bilingual instructions. No host patch or profile edits.
