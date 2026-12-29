## Context
The fork supplies a private broker. Stock OMP offers an answerable prompt and a separate veto. It does not identify a human decision on the final event.

## Goals / Non-Goals
Keep policy, context, routing, observation and lifecycle in the extension. No alternative shell, permanent permissions or changes to OMP.

## Decisions
Use the existing ReviewChain with the host registry and the operator's grant authority. Select `ompAuto.mode` in that layer because project environment variables cannot consent to data transfer. Match each user entry to a delivered direct input. Never treat tool output or a delegated assignment as direct consent. Defer human checks to OMP when already prompting. Scope pending results to this call, session, directory and turn. Verify the public API via loopback RPC and the packed extension.

## Risks / Trade-offs
No UI or ACP override. Do not infer consent from IDs alone. A second confirmation is preferable to dropping a critical gate. The operator must opt in to sending context. Keep the reference release unchanged.
