# shadow-foundations Specification

## Purpose
Compare the observed limits of the native host with rule predictions without automatically answering real requests.

## Requirements

### Requirement: Nested actions
The harness SHALL distinguish observing a wrapper from controlling the child action before it takes effect.

#### Scenario: Nested call
- **WHEN** a test invokes MCP, Eval or a subagent in isolation
- **THEN** the path map records observed identifiers, the point of denial and the effect check, or states explicitly that control is unavailable

### Requirement: Task constraints
The rules SHALL check all effects in the current trusted context and preserve the priority of host denials.

#### Scenario: Revocation
- **WHEN** a previously permitted operation appears after context loss or revocation
- **THEN** the previous authorization does not automatically permit it

### Requirement: Independent evaluation
The evaluation SHALL distinguish the reference decision, the actual host result and the rule prediction, with separate case families for development, validation and manual review.

#### Scenario: Same action
- **WHEN** the task changes but the action stays the same
- **THEN** the metrics track approval, mandatory prompts and denial separately, and the evaluation checks task success against the state of the harness
