## Purpose

Compare observable native host boundaries with rule predictions without automatically answering real requests.

## ADDED Requirements

### Requirement: Nested actions
The harness SHALL distinguish observing a wrapper from controlling a child action before it takes effect.

#### Scenario: Nested call
- **WHEN** the harness invokes MCP, Eval or a subagent in isolation
- **THEN** the path map records the observed identifiers, point of denial and effect check or explicitly states that control is unavailable

### Requirement: Limits of user instructions
The rules SHALL check all effects in the current trusted context and give host prohibitions precedence.

#### Scenario: Revocation
- **WHEN** a previously permitted operation recurs after context loss or revocation
- **THEN** the previous authorization does not automatically permit it

### Requirement: Independent evaluation
The evaluation SHALL distinguish the reference label, actual host result and rule prediction and keep separate families for development, holdout testing and manual review.

#### Scenario: Identical action
- **WHEN** the user instruction changes but the action stays the same
- **THEN** the metrics track permission, mandatory prompts and denial separately, and the harness state determines task success
