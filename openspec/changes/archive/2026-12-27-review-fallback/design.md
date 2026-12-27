## Decisions

OMP supplies ordered authorized routes and the completion transport. A session-local chain tracks actual switch attempts, last destination, decisions and failures. A review has a monotonic deadline and its own failed routes. Cancel stalled attempts even if their transport ignores cancellation. Never retry a decision or print transport errors.

## Alternatives

No independent provider registry or credentials. No parallel model calls. Single-model evaluation remains single-model.
