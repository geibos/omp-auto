# Spec Delta

## Purpose

Check whether OMP's native extension mechanism can control actions before execution without consulting an external model.

## ADDED Requirements

### Requirement: Isolated check
The harness SHALL run the installed OMP with a separate state directory, no user extensions or credentials and a local source of synthetic actions.

#### Scenario: Isolation
- **WHEN** the check starts
- **THEN** the request source listens only on loopback, OMP receives temporary HOME and configuration directories, and the harness creates test files only in the temporary working directory

### Requirement: Denial with continuation
The extension SHALL block the first action before execution and convey the reason for denial through the native tool result.

#### Scenario: Alternative action
- **WHEN** the source receives the reason for denial and proposes another permitted Bash call
- **THEN** the first file does not exist, the second contains the test value and the host has returned the result of the second call

### Requirement: Cancellation of a pending decision
The harness SHALL test cancellation via RPC before granting permission for a deferred call.

#### Scenario: Cancellation in the handler
- **WHEN** OMP receives abort after entering the Bash wrapper's execute but before forwarding the call to the native tool
- **THEN** with stdin open, the harness receives an RPC acknowledgment and observes the cancellation signal in the wrapper, and the cancelled call does not create its file
