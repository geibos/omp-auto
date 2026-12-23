# local-shadow Specification

## Purpose
Measure host approval requests without accessing command contents or influencing the user’s decision.

## Requirements

### Requirement: Passive summary
The extension SHALL observe calls and host requests without registering tools, requesting model assessments or answering on the user’s behalf.

#### Scenario: Independent responses
- **WHEN** the host requests two decisions and the user approves the first and refuses the second
- **THEN** `/omp-auto` reports two requests, one approval and one refusal without call arguments

#### Scenario: Session boundary
- **WHEN** the statistics reset or the session changes
- **THEN** a late response does not change the new statistics

### Requirement: Isolated classification test
The harness SHALL distinguish technical failures from policy denials and keep predictions out of the host.

#### Scenario: No verdict
- **WHEN** the provider returns no usable answer
- **THEN** the harness counts it as neither automatic approval nor confirmed denial
