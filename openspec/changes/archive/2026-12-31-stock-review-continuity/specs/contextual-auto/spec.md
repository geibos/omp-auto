## ADDED Requirements

### Requirement: Stock review continuity
The extension SHALL preserve restrictions when projecting older evidence. It MUST NOT reuse a prior verdict or treat a summary as consent.

#### Scenario: Unrepresentable constraint
- **WHEN** verified restrictions cannot be preserved in the bounded input
- **THEN** the decision requires a person or fails closed

#### Scenario: Restart
- **WHEN** an operator resumes a persistent session and sends a fresh request
- **THEN** only evidence verified against the same session, directory and branch may provide historical context, never a stored permission

### Requirement: Scoped review reuse
The extension SHALL restrict local read shortcuts to verified task scopes and isolate prompt reuse by session and model.

#### Scenario: Delegated read
- **WHEN** a linked agent requests a local read
- **THEN** sensitive, nonlocal, ambiguous and unverified inputs remain subject to review

#### Scenario: Changed evidence
- **WHEN** the operator input, identity, relevant history or effective action changes
- **THEN** cached context cannot transfer approval to the new action

#### Scenario: Cache disabled
- **WHEN** operator settings disable prompt caching
- **THEN** the transport does not opt back in
