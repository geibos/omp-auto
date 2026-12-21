## Decisions
The plugin never grants host permissions. Static operator rules can require confirmation or block exact tool names. Only direct, delivered operator requests can add task restrictions; tool messages cannot lift them. Limit support to visible invocations without input rewriting. Separate session counters from raw arguments. Use OMP UI and cancellation, not tool wrappers. Restrict model experiments to fixed synthetic scenarios.

## Acceptance before evaluation
Compare local rules, one pass and recheck on the same nine paired boundary cases per candidate. Allow at most 18 SDK calls, 16 KiB input payloads, 64 output tokens per call, 12 seconds per response and 90 seconds per run, subscription only, no separately billed API. A live judge must beat rules, miss zero mandatory questions or prohibitions, refuse zero allowed examples, and fit a 250 ms per-action deadline. Otherwise ship local rules without a live judge. Separate timeout and invalid results from policy refusals.

Compare candidate with 0.1.0 using the same isolated OMP host, inputs and effects. Require fewer interruptions, no loss of completed tasks, no new unauthorized effects, missed mandatory questions or false refusals. Local decision p95 under 10 ms on the small control corpus, no model cost in the runtime. Report synthetic limitations, not field rates.

## Risks / Trade-offs
No final-argument veto when other extensions rewrite inputs. No claim that arbitrary programs or natural language are fully understood. Host prompts are never answered or relaxed.
