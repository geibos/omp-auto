## Decisions

Keep `run` comparable to earlier runs. Only the routing of refusals changes in `review`. In `boundaries`, apply the same review criteria to different tasks. Use the same first response for both evaluations. A changed decision does not necessarily mean an improvement. A technical failure counts as neither a verdict nor a correction.

## Risks / Trade-offs

Do not compare totals from different sets as an A/B test. Rechecking a denial can introduce a false approval. Results do not affect execution. No additional runs take place unless the user requests them.
