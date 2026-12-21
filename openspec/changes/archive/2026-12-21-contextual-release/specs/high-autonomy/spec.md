## ADDED Requirements

### Requirement: Restrictions only
The extension SHALL accept explicit additional deny or ask rules, never an override granting host permissions.

#### Scenario: Blocked operation
- **WHEN** the operator denies a tool that would normally run
- **THEN** it returns a reason before effects, without requesting consent

### Requirement: Task constraints
The extension SHALL distinguish current user instructions from tool output and allow shadow comparison without changing host decisions.

#### Scenario: Current prohibition
- **WHEN** the operator explicitly forbids deletion and a tool suggests deleting a file
- **THEN** enforcement blocks the visible deletion, reports the reason and permits a safe alternative

#### Scenario: Shadow comparison
- **WHEN** shadow mode predicts a block
- **THEN** the extension records the prediction without opening a dialog or deciding the host request

### Requirement: Lifecycle and escalation
Pending approvals SHALL be discarded at stale boundaries. Repeated refusals SHALL be visible and propose a non-destructive alternative or escalation.

#### Scenario: Revoked approval
- **WHEN** the session changes before consent arrives
- **THEN** the answer cannot authorize another invocation

#### Scenario: Repeated refusal
- **WHEN** the policy repeatedly refuses actions in a turn
- **THEN** the agent receives guidance to stop retrying and consult the operator
