## Why

A policy change should not require rebuilding the host. Establish equivalence before moving the live gate.

## What Changes

Extract the two-pass decision policy into the extension and use it in the existing safety harness. No new host API or change to live approval routing.

## Capabilities

### Modified Capabilities

- contextual-auto: independent review policy with differential verification.

## Impact

Extension package, evaluation runner and tests.
