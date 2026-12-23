## Decisions

Use `--trusted-extension` with one absolute path instead of general discovery. In the tested configuration, no second extension can replace the input later. Do not extend this decision to mixed configurations. Keep the standard restrictions and do not force `yolo`. Never answer a host prompt automatically. Apply an additional veto through `tool_call`; consent only allows the standard check to continue. Do not cache answers.

Inspect the visible arguments of the current call, not the history. Stop the action if the UI is unavailable, the request is canceled, the session changes, another request is pending or a child agent attempts a critical operation. Show the mode and reason without storing raw arguments in the statistics. Exiting and starting normally restores the previous set of extensions.

## Risks / Trade-offs

The user deliberately chose fewer dialogs over coverage equivalent to Smart Approve. Static heuristics cannot recognize all commands, scripts, dynamic inputs and consequences. A separate session does not restrict the OS, network, other processes or jobs already running. Do not treat this mode as proof of readiness to approve host requests automatically.
