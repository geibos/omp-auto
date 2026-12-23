## Context

Use the same model on loopback and a separate temporary profile for each run. Calls are synthetic and have no access to history.

## Decisions

Check events against effects and the result rather than relying on dialog text. The approval request notification and a regular tool_call occur at different points in execution. Test loading with an error inside an existing file rather than a missing file.

## Risks / Trade-offs

Observing dialog cancellation does not guarantee that an arbitrary tool will stop. Strict loading of a single module does not prove compatibility with all installed extensions. The TUI test depends on the terminal environment.
