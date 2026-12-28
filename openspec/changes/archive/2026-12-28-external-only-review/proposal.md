## Why

Two copies of the model policy and time allocation can diverge. The extension is now the only implementation.

## What Changes

- **BREAKING**: selecting auto-review without a registered and explicitly chosen policy requires a human answer for calls needing review. There is no implicit reviewer or provider call.
- Keep normal host restrictions, provider transport and session checks. Move policy-specific regression cases to the extension.

## Capabilities

### Modified Capabilities

- contextual-auto: require explicit selection, preserve all other modes.

## Impact

Update both sources as a pair. Do not change the installed profile.
