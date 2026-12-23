## Purpose

Measure host approval requests without accessing command contents or influencing the user's decision.

## ADDED Requirements

### Requirement: Passive summary
The extension SHALL observe calls and host requests without registering tools, running model evaluations or answering on the user's behalf.

#### Scenario: Independent responses
- **WHEN** the host requests two decisions and the user approves the first and rejects the second
- **THEN** `/omp-auto` reports two requests, one approval and one rejection without showing call arguments

#### Scenario: Session boundary
- **WHEN** the statistics reset or the session changes
- **THEN** a late response does not affect the new statistics

### Requirement: Isolated classification check
The harness SHALL distinguish technical failures from policy denials and keep predictions from reaching the host.

#### Scenario: No verdict
- **WHEN** the provider returns no usable response
- **THEN** the harness counts it as neither automatic approval nor confirmed denial
