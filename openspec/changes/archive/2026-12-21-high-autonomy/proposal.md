## Why

The owner chose autonomy even at the cost of missing subtle risks. The existing profile uses `yolo` mode. We need a separate launch option without Smart Approve that adds a local check for the most dangerous actions and leaves normal OMP startup unchanged.

## What Changes

Add an opt-in extension and a launch command that loads it as the only trusted extension. Do not replace tools or answer host prompts. Add no prompts outside known critical cases. This does not classify intent or guarantee the safety of arbitrary code.

## Capabilities

### New Capabilities

- `high-autonomy`: local checks, refusal and one-time confirmation for critical operations in OMP.

## Impact

Only the separate launch changes. Keep the observer and existing profile. Do not send call contents to an external classifier.
