## ADDED Requirements

### Requirement: A single owner for approvals
The harness SHALL measure native RPC prompts and file effects separately on the unmodified host, with a passive observer and with an experimental Bash wrapper.

#### Scenario: One-time approval
- **WHEN** the user approves one fixed call in `always-ask` mode
- **THEN** the host asks for confirmation exactly once and writes the test marker once

#### Scenario: Rejection and cancellation
- **WHEN** the user rejects or cancels the next request
- **THEN** neither call leaves a file marker

#### Scenario: Explicit denial
- **WHEN** `bash.patterns` prohibits the test operation
- **THEN** neither the unmodified host nor the host with the observer requests approval or executes the operation, and the harness records any discrepancy in the wrapper's behavior without approving the operation
