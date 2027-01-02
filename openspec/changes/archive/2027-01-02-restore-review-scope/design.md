# Design

## Context

The fork assembled evidence inside the broker; official OMP exposes events. A provider call ID alone is ambiguous. Operator settings already choose the review chain.

## Goals / Non-Goals

Use existing signals, not a second broker. No automatic execution based on a missing ID, no new sources of consent, no full tool output, no change to mandatory prompts or provider selection.

## Decisions

Use approval IDs for exact matches and keep the verified legacy path separate. Bind each to the session, agent, turn, tool, working directory, mode and actual input. A local approval is not permission to bypass a veto. Retire consumed and stale records.

Personal `ompAuto.context` sets optional `userChars`, `actionChars`, `evidenceChars` (defaults 12000/12000/4000, ceilings 240000/80000/40000). Reduce configured budgets below 100k tokens proportionally to the smallest active review window. Unknown windows cannot expand the defaults. Keep whole constraints and action; trim optional evidence first. Track overflow separately. Clarify routine work in reviewer guidance without changing verdict thresholds.

## Risks / Trade-offs

Larger requests can disclose more data and take longer. Keep defaults, require operator choice for expansion, preserve filtering and a single deadline. Handoffs are not clicks. Avoid blanket read exemptions and timeout increases without measurements.

## Migration Plan

Check the packed build on stock OMP with isolated RPC and local providers. Install a pinned local package without publishing. Restore the prior binary, profile and plugin from backup if verification fails.
