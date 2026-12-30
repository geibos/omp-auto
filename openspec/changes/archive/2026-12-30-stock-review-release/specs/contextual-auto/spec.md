## ADDED Requirements

### Requirement: Review evidence, decisions and outcomes
Stock review SHALL preserve explicit operator constraints under long histories, reject ambiguous JSON, and count decisions separately from execution. A registered MCP command MAY provide evidence about help but SHALL NOT grant permission.

#### Scenario: Repeated explicit prohibition
- **WHEN** an unchanged action is attempted again after an explicit user prohibition in the same request
- **THEN** the extension refuses the retry without spending another review, and clears that decision on a new request or identity change

#### Scenario: Long branch
- **WHEN** a long verified branch exceeds the review budget
- **THEN** the current instruction and earlier constraints take priority over incidental evidence, and loss of necessary context requires human review

#### Scenario: Duplicate verdict
- **WHEN** a JSON verdict repeats a key, including through escaping
- **THEN** no route can use that reply for automatic approval

#### Scenario: MCP help
- **WHEN** a user requests help for a registered MCP command
- **THEN** review distinguishes schema help from executing the operation while respecting prohibitions, prior confirmation, and additional effects

#### Scenario: Approval without success
- **WHEN** a tool is approved but fails or never runs
- **THEN** the session reports the decision separately and does not count execution as successful
