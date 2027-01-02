## ADDED Requirements

### Requirement: One-use stock approval correlation
Stock review SHALL correlate final calls by approval ID when supplied, without treating the ID itself as authorization or bypassing a veto.

#### Scenario: Concurrent calls
- **WHEN** two calls share a provider ID but have distinct approval requests
- **THEN** a matching resolution applies once to its own unchanged call only, regardless of completion order

#### Scenario: Missing or stale evidence
- **WHEN** the ID conflicts, input changes, the session changes, or a decision expires
- **THEN** the previous approval cannot authorize the operation; legacy hosts retain their verified one-call behavior

### Requirement: Operator-controlled review window
The reviewer SHALL honor bounded personal context limits, adapt to reviewer capacity and preserve the full action and verified restrictions or defer to the operator. It MUST NOT grant authority from extra evidence.

#### Scenario: Personal limits and fallback
- **WHEN** the operator sets user, action or evidence limits and a fallback has a smaller context window
- **THEN** all routes receive the same bounded context sized for the smallest route, and project settings cannot expand it

#### Scenario: Large action or long history
- **WHEN** verified material cannot fit
- **THEN** the operator can distinguish overflow from missing evidence without logging the material, and no truncated action can run automatically

#### Scenario: Requested work versus reserved choice
- **WHEN** the user asks for routine work without reserving a decision
- **THEN** the reviewer is instructed not to invent a checkpoint, while explicit prohibitions and required confirmations still apply
