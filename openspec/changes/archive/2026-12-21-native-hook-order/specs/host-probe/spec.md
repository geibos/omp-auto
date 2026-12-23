## ADDED Requirements

### Requirement: Native handlers
The harness SHALL measure OMP behavior without replacing Bash.

#### Scenario: Input changes
- **WHEN** one extension changes the arguments to prohibited values and another observes the call, in both load orders
- **THEN** the host still enforces the denial and the call has no file effect

#### Scenario: Cancellation before display
- **WHEN** an RPC abort arrives while tool_approval_requested is waiting
- **THEN** the handler sees the cancellation with stdin open, and the call neither executes nor displays a dialog

#### Scenario: Required loading
- **WHEN** a module throws an initialization error under --trusted-extension
- **THEN** the process exits with an error without emitting ready

#### Scenario: Terminal
- **WHEN** the scripted provider requests an action that requires approval in the TUI
- **THEN** the harness observes the actual dialog and checks the file effect after the response
