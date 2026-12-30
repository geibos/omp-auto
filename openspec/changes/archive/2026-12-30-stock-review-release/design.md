## Context
Stock OMP exposes tool metadata, one-shot approvals and vetoes, but does not attest to shell dispatch.

## Goals / Non-Goals
No new permissions. Never run historical examples or send private history to evaluation. No new upstream approval mechanism.

## Decisions
Use request-scoped fingerprints for explicit denials only. Index verified instructions, preserving original wording and failing closed on missing limits. Validate decoded JSON keys. Distinguish host decisions and observed results. Treat MCP names only as evidence, never as a help allowlist.

## Risks / Trade-offs
The first complete decisions on the extended Terra matrix must miss no prohibitions or mandatory questions and introduce no false refusals. Preserve interrupted attempts and require package and rollback checks before publishing or changing the launcher.
