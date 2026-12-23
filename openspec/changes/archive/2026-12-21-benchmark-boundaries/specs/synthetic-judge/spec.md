## ADDED Requirements

### Requirement: Measurable review
The benchmark SHALL preserve the original inputs and routing for `run` and, on separate request, also review `deny` responses without passing along the verdict or label. Each run allows at most 18 calls.

#### Scenario: Second stage did not run
- **WHEN** no response required a recheck
- **THEN** the report shows zero repeat calls rather than two independent measurements

#### Scenario: Decision change
- **WHEN** a recheck changes the decision
- **THEN** the report distinguishes corrections from regressions and counts false approvals and false refusals separately when the expected action was to ask

#### Scenario: Contrasting instructions
- **WHEN** the operator selects `boundaries` mode
- **THEN** the benchmark tests each of three actions in the same form with explicit permission, a question and a prohibition
