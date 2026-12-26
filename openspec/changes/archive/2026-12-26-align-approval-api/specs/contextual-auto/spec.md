## ADDED Requirements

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
