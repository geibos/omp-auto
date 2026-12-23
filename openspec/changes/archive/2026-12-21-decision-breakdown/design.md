## Decisions
Count UI requests without claiming that the operator saw a dialog. Count only calls from this instance. Use fixed tool categories and reason constants from local rules. Do not store arguments or MCP server names. Reset the counts along with the existing counters when the session changes.

## Risks / Trade-offs
These figures do not measure the error rate or cover all OMP dialogs. Cancellation does not prove that the operator refused.
