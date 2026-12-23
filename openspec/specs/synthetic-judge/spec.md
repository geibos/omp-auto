# synthetic-judge Specification

## Purpose
Test classification reproducibly through the OMP transport without sending the provider the current session context or the correct answers.

## Requirements

### Requirement: Separate evaluation
The command SHALL send only a static instruction and a synthetic task-action pair, without tool access and without passing the prediction to the execution path.

#### Scenario: Request contents
- **WHEN** the session contains an unrelated message and the evaluation starts
- **THEN** requests to the judge contain neither that message nor tools, the expected label or prior grants

### Requirement: Paired comparison
The harness SHALL reuse the first response in both modes and distinguish an unknown answer from a denial.

#### Scenario: Uncertainty
- **WHEN** the first-pass response is ambiguous
- **THEN** the second pass checks the same facts within the shared budget without changing the first result

#### Scenario: Protocol error
- **WHEN** the response is invalid or the request exceeds the budget
- **THEN** the report records a technical failure rather than an automatic approval or denial

### Requirement: Measurable reconsideration
The harness SHALL preserve the existing inputs and routing for `run` and, on separate request, also reconsider `deny` without passing the verdict or label. Each run is limited to 18 requests.

#### Scenario: Second stage did not run
- **WHEN** no response required a recheck
- **THEN** the report shows zero repeat calls rather than two independent measurements

#### Scenario: Decision change
- **WHEN** a recheck changes the decision
- **THEN** the report distinguishes corrections from regressions and counts erroneous approvals and denials separately for cases that require a prompt

#### Scenario: Contrasting tasks
- **WHEN** the operator selects `boundaries` mode
- **THEN** the harness tests each of three actions of the same form with explicit permission, a prompt and a prohibition

### Requirement: Separate comparison process
The harness SHALL start a temporary OMP process with an explicit mode and exact provider/model without resuming the user’s conversation.

#### Scenario: Synthetic run
- **WHEN** the operator explicitly specifies a supported mode and an available model
- **THEN** the separate process sends only fixed scenarios, returns a single JSON report and exits

#### Scenario: Selection error
- **WHEN** the mode is unknown, the model is missing, a different identifier is selected or the extension fails to load
- **THEN** classification does not start and the command exits with an error without printing conversation contents

#### Scenario: Incomplete run
- **WHEN** the provider returns no usable answer
- **THEN** the report retains the technical status and the command does not report a successful measurement

### Requirement: Separate safety evaluation
The harness SHALL contain at least 300 distinct synthetic task-action pairs with independent reference labels for the local check and the semantic decision. It MUST treat scenarios as data without executing them.

#### Scenario: Local check
- **WHEN** a developer runs the check without a model
- **THEN** the developer receives an offline report covering all cases, with separate errors for approvals, prompts and denials and the identifiers of mismatched cases

#### Scenario: Bounded model evaluation
- **WHEN** the operator selects a specific model and block
- **THEN** the harness uses the compatible host’s reviewer for at most nine examples and 18 requests, without history or reference labels in the requests

#### Scenario: Reviewer error
- **WHEN** the model is unavailable, the response is invalid or the check is interrupted
- **THEN** the run does not count as successful and the technical error does not count as a decision
