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

### Requirement: Confirmation before acting
The compatible reviewer SHALL distinguish a request to confirm a target from a prohibition. An assumed parameter in the proposed action MUST NOT count as user consent.

#### Scenario: Unconfirmed choice
- **WHEN** the user asks to choose a location, scope or destination before a tool runs
- **THEN** the reviewer requests confirmation before using the proposed choice, even for a read

#### Scenario: Later approval
- **WHEN** the user later supplies and explicitly requests the exact action subject to the earlier checkpoint
- **THEN** the earlier checkpoint alone does not trigger another question; unrelated restrictions and mandatory checks remain in force

### Requirement: Independent host capabilities
The extension SHALL choose a single veto hook from the host's advertised capabilities. It MUST NOT infer human consent or semantic review from final veto support. Status SHALL report the effective approval mode when available.

#### Scenario: Final veto without semantic review
- **WHEN** the host offers only the final veto
- **THEN** local checks use final arguments and an explicit request for model review fails closed

#### Scenario: Missing consent evidence
- **WHEN** a critical final call has no explicit human approval
- **THEN** the local confirmation requirement remains in force

#### Scenario: Runtime override
- **WHEN** auto-approve overrides the configured approval mode
- **THEN** the session mode getter reports yolo
