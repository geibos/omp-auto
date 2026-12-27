## ADDED Requirements

### Requirement: Portable review policy
The extension SHALL evaluate a supplied context and model response without invoking tools. The policy MUST preserve explicit constraints, vetoes and the shared deadline across assessments.

#### Scenario: Unresolved high risk
- **WHEN** triage reports high risk without a veto or constraint
- **THEN** only a full assessment with sufficient authorization can permit the call

#### Scenario: Ambiguous response
- **WHEN** a malformed assessment might contain a veto
- **THEN** the result is a request for human review, not automatic approval
