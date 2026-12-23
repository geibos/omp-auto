## Why

Updating research code should not interrupt a working session. Researchers can run the latest synthetic suite in a separate process without adding benchmark tools to the main chat.

## What Changes

Add a terminal command that requires a mode name and an exact model identifier. Reuse the existing `judge.ts` without changing the classifier or observer.

## Capabilities

### Modified Capabilities

- `synthetic-judge`: execution outside the working session, model verification and a machine-readable report.

## Impact

Only the separate OMP process. Do not change the user’s model, working profile or the state of other sessions.
