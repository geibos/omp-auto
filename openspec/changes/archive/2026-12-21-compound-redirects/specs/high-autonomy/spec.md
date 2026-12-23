## ADDED Requirements

### Requirement: Redirections in compound calls
The check SHALL distinguish input redirection from output to a protected file without missing a subsequent critical operation.

#### Scenario: File descriptor before deletion
- **WHEN** `2>&1` or `2>log` precedes a deletion
- **THEN** the call requires consent

#### Scenario: Reading
- **WHEN** an ordinary command reads `/etc/hosts` through input redirection
- **THEN** the check does not treat this as a file modification
