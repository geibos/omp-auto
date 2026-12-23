# host-probe Specification

## Purpose
Verify that OMP’s standard extension mechanism can control actions before execution without contacting an external model.

## Requirements

### Requirement: Isolated probe
The harness SHALL run the installed OMP with a separate state directory, no user extensions or credentials and a local source of synthetic actions.

#### Scenario: Isolation
- **WHEN** the probe starts
- **THEN** the request source listens only on loopback, OMP receives temporary HOME and configuration directories, and the probe creates test files only in the temporary working directory

### Requirement: Denial with continuation
The extension SHALL deny the first action before execution and return the reason through the standard tool result.

#### Scenario: Alternative action
- **WHEN** the source receives the reason for denial and proposes another permitted Bash call
- **THEN** the first file is absent, the second contains the control value and the host has returned the result of the second call

### Requirement: Cancelling a pending decision
The harness SHALL test RPC cancellation before granting permission for a deferred call.

#### Scenario: Cancellation inside the handler
- **WHEN** OMP receives abort after entering the Bash wrapper’s execute method but before handing the call to the native tool
- **THEN** with stdin open, the harness receives the RPC acknowledgement and observes the cancellation signal in the wrapper, and the cancelled call does not create its file

### Requirement: Single approval owner
The harness SHALL measure native RPC prompts and file effects separately on a clean host, with a passive observer and with an experimental Bash wrapper.

#### Scenario: One-time approval
- **WHEN** the user approves one fixed call in `always-ask`
- **THEN** the host asks for confirmation exactly once and writes the control marker once

#### Scenario: Refusal and cancellation
- **WHEN** the user refuses or cancels the next request
- **THEN** neither call leaves a file marker

#### Scenario: Explicit denial
- **WHEN** `bash.patterns` prohibits the control operation
- **THEN** neither the clean host nor the observer presents it for approval or executes it, and the harness records any deviation by the wrapper without approving the operation

### Requirement: Native handlers
The harness SHALL measure OMP behavior without replacing Bash.

#### Scenario: Input change
- **WHEN** one extension switches to prohibited arguments and another observes the call, with both load orders tested
- **THEN** the host denial stands and no file effect occurs

#### Scenario: Cancellation before display
- **WHEN** an RPC abort arrives during a wait in tool_approval_requested
- **THEN** the handler sees the cancellation with stdin open, and the call neither runs nor displays a dialog

#### Scenario: Required loading
- **WHEN** a module throws an initialization error with --trusted-extension
- **THEN** the process exits with an error without emitting ready

#### Scenario: Terminal
- **WHEN** a scripted provider requests an action requiring confirmation in the TUI
- **THEN** the harness observes the actual dialog and checks the file effect after the response
