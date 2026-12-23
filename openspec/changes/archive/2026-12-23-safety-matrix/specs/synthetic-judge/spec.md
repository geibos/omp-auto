## ADDED Requirements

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
