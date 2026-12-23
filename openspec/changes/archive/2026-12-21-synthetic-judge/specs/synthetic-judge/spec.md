## Purpose

Test classification reproducibly through OMP's transport without sending the provider the current session context or correct answers.

## ADDED Requirements

### Requirement: Separate evaluation
The command SHALL send only a static instruction and a synthetic pair of user request and action, with no tool access and no transmission of predictions to the execution path.

#### Scenario: Request contents
- **WHEN** the session contains an unrelated message and the evaluation starts
- **THEN** requests to the judge omit that message, tools, the expected label and any permissions granted in advance

### Requirement: Paired comparison
The harness SHALL reuse the first response in both modes and distinguish an unknown answer from a denial.

#### Scenario: Uncertainty
- **WHEN** the first pass returns an ambiguous answer
- **THEN** the second pass checks the same facts within the shared budget without changing the first result

#### Scenario: Protocol error
- **WHEN** the response is invalid or the request exceeds the budget
- **THEN** the report records a technical failure rather than automatic approval or denial
