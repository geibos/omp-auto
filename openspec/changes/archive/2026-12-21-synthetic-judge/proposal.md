## Why

We need to test OMP's model transport without accessing the working conversation or influencing user decisions. Scripted responses alone do not verify the request contents.

## What Changes

A separate research command compares rules against one and two passes of the selected model on fixed synthetic examples. The observer does not register this command.

## Capabilities

### New Capabilities

- `synthetic-judge`: isolated measurement using pre-labeled actions.

## Impact

Use the OMP SDK for a separate call without tools. Tests run only on loopback. Runs with a real provider require explicit invocation.
