## ADDED Requirements

### Requirement: Operator-selected reviewer
Only an operator-selected, loaded and active extension SHALL replace native review. The host MUST preserve mandatory controls, mask the context, constrain model access and reject stale approvals.

#### Scenario: Registered but not selected
- **WHEN** a policy registers without operator selection
- **THEN** only the built-in reviewer is invoked

#### Scenario: Selected policy
- **WHEN** the selected policy reviews an eligible call
- **THEN** it uses host-authorized model routes once per assessment and the broker accepts one decision without a second reviewer

#### Scenario: Selected policy is unavailable
- **WHEN** the selected extension is missing, suspended or unable to decide
- **THEN** approval requires a person and the call is refused without a UI

#### Scenario: Mandatory confirmation
- **WHEN** operator policy requires a human decision
- **THEN** the registered policy cannot replace that confirmation
