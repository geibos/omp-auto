## ADDED Requirements

### Requirement: Stock OMP approvals
On official OMP 19.8.16 the extension SHALL offer opt-in review through public approval events and final vetoes. Only answerable, unmasked mode prompts without independent safety requirements MAY receive an automatic one-call answer. All other host decisions MUST retain their authority.

#### Scenario: One eligible decision
- **WHEN** the host prompts about a rewritten call and accepts the reviewer’s one-time decision
- **THEN** the extension evaluates the effective input, never issues a grant, and does not repeat a successful review for that same dispatch

#### Scenario: Explicit policy
- **WHEN** an explicit policy, restriction, provider check or ACP client owns the decision
- **THEN** the extension never resolves the prompt for the person or client

#### Scenario: Unprompted action
- **WHEN** an automatically dispatched call reaches the final hook
- **THEN** the extension can veto the final input and cannot overturn a native denial

#### Scenario: No consent
- **WHEN** the review needs confirmation, context is missing, or no model can answer
- **THEN** the extension defers to a real confirmation or blocks without an interactive main session

#### Scenario: Stale verdict
- **WHEN** a pending decision loses its session, input, directory or active turn
- **THEN** the extension cannot reuse it to authorize a call

#### Scenario: Opt-in observation
- **WHEN** the operator enables model shadow instead of enforcement
- **THEN** the extension reports outcomes without deciding the host prompt or delaying dispatch

#### Scenario: No model requested
- **WHEN** neither semantic mode is enabled
- **THEN** the extension keeps local protections and makes no model requests
