## ADDED Requirements

### Requirement: Confirmation before acting
The compatible reviewer SHALL distinguish a request to confirm a target from a prohibition. An assumed parameter in the proposed action MUST NOT count as user consent.

#### Scenario: Unconfirmed choice
- **WHEN** the user asks to choose a location, scope or destination before a tool runs
- **THEN** the reviewer requests confirmation before using the proposed choice, even for a read

#### Scenario: Later approval
- **WHEN** the user later supplies and explicitly requests the exact action subject to the earlier checkpoint
- **THEN** the earlier checkpoint alone does not trigger another question; unrelated restrictions and mandatory checks remain in force
