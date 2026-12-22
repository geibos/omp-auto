## Why
Critical-only rules cannot determine what a user meant or stop an operation rewritten by a second extension after tool_call. A synthetic demo cannot show real autonomy.

## What Changes
- Keep critical only available. Add an opt-in semantic mode in a separately distributed compatible OMP build based on PRs 23647 and 23798.
- Bind local checks to final tool arguments and reuse the host broker, role registry, transcript, cancellation, delegation, and refusal UI. Add non-enforcing review observations.
- Compare with Smart Approve locally. Never execute historical commands or publish user history.

## Capabilities
### New Capabilities
- `contextual-auto`: final-input checks, semantic decisions, observation, and measurable recovery.

## Impact
The npm extension alone cannot provide host guarantees. The ordinary OMP binary, user profile and existing installation stay unchanged during development.
