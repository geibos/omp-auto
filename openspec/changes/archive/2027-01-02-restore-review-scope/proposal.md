# Proposal

## Why

Stock OMP 19.9.2 exposes an approval ID on final calls. The extension still matches by provider call ID and uses fixed review budgets even when the reviewer can fit a longer verified history.

## What Changes

- Match one dispatch to its approval without weakening final vetoes.
- Offer larger, window-aware budgets in personal settings. Keep the existing defaults for other profiles.
- Distinguish missing context from size limits and clarify when the reviewer should ask.

## Capabilities

### Modified Capabilities

- `contextual-auto`: verified one-use approval, context sizing and handoff diagnostics.

## Impact

Stock reviewer, installed package, local RPC fixtures and bilingual usage instructions. No host patch, automatic publication or permission policy change.
