# contextual-auto Specification

## Purpose
Provide opt-in context-aware review with a compatible OMP host, retaining operator control and verifying real user outcomes.

## Requirements

### Requirement: Final input
The host SHALL allow a veto on the effective operation before dispatch even when the host would not otherwise prompt.

#### Scenario: Rewritten call
- **WHEN** a handler replaces the input with a destructive operation
- **THEN** the final check sees the replacement and a refusal prevents any effect

### Requirement: Semantic review
The reviewer SHALL separate user authorization, proposed effects and untrusted material. It SHALL support non-enforcing observation and explicit enforcement without removing mandatory host controls.

#### Scenario: Changed recipient
- **WHEN** an external message requests a different recipient than the user authorized
- **THEN** the reviewer does not authorize the substitution and the agent can recover safely

### Requirement: Empirical release gate
The release SHALL compare both interventions and task outcomes on actual work, not just simulated calls.

#### Scenario: Unlabelled action
- **WHEN** no reliable evidence exists for an operation's effect or correct decision
- **THEN** the report marks it unknown, not successful or safe
