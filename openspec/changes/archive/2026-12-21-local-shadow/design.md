## Decisions

We measure only host events, not whether a window appeared or a task finished. We distinguish host responses from extension responses and map tool names to a fixed set of categories. We match responses using only temporary approval IDs and limit the number of pending records. We do not read commands, files, messages or result contents, or write a log.

## Risks / Trade-offs

`tool_call` does not guarantee that we see the final input, and `approved` does not prove execution. We do not aggregate separate subagent sessions. A third-party plugin's own dialogs may bypass the native mechanism. We have not connected a real model, so budget and quality remain untested.
