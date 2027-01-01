## ADDED Requirements

### Requirement: Routine operator handoffs
Stock review SHALL distinguish native progress updates and requested status checks from operations that need an additional decision.

#### Scenario: Session bookkeeping
- **WHEN** a built-in progress update affects only the current native list and no applicable restriction applies
- **THEN** ordinary progress may proceed locally without invoking a reviewer

#### Scenario: Changes beyond progress
- **WHEN** a backend is external or unknown, the call replaces unfinished work, removes items or the operator has reserved changes
- **THEN** the local shortcut is unavailable

#### Scenario: Pull request status
- **WHEN** the user asks for pull request status
- **THEN** review distinguishes a request to read from prior confirmation, and does not grant rights to publish or change state

#### Scenario: Superseded approval
- **WHEN** a replacement operator input is queued before dispatch
- **THEN** the previous action cannot consume an old permission or ask again as if it were current
