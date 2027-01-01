## Why
Native session progress updates can trigger manual prompts, a PR status question can be mistaken for an instruction to ask, and pending input can produce a second dialog for superseded work.

## What Changes
Recognize local OMP bookkeeping, preserve review for external and destructive changes and distinguish a GitHub lookup from a write.

## Capabilities
### Modified Capabilities
- contextual-auto: operator handoffs in the main session.

## Non-goals
No blanket Bash approvals or changes to host policy.
