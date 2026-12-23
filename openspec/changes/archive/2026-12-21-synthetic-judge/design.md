## Decisions

Run the evaluation through a separate command without registering tools. Look up the current session's model in the registry and pass a fresh context to `completeSimple` rather than the conversation to `runEphemeralTurn`. The first stage must return one word. If the answer is ambiguous, use a different instruction to check the same input a second time. Compare raw verdicts with the reference labels. They neither replace `decide` or `predict` nor grant permission.

## Risks / Trade-offs

Application-level limits do not guarantee an exact provider bill or network attempt count. The scripted provider tests only the protocol. Nine steps are insufficient to judge model quality. The observer retains the working session's statistics.
