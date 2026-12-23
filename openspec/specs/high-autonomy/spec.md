# high-autonomy Specification

## Purpose
Provide an opt-in high-autonomy mode for a trusted OMP user, with local confirmation of recognized critical effects.

## Requirements

### Requirement: Restricted startup
The launcher SHALL load only the selected extension, require successful initialization and leave saved OMP settings unchanged.

#### Scenario: Ordinary action
- **WHEN** the agent proposes an ordinary local operation
- **THEN** the extension adds no dialog and does not override any OMP decision, including an explicit denial

### Requirement: One-time choice
The extension SHALL pass a recognized critical action to the host only after the operator gives explicit, one-time consent.

#### Scenario: Deletion or shutdown
- **WHEN** a visible call includes irreversible deletion or stops a production service
- **THEN** refusal prevents the effect and tells the agent why, and a retry requires fresh consent

#### Scenario: Cancellation
- **WHEN** no interface is available or the wait is cancelled
- **THEN** the critical action receives no authorization

### Requirement: Standard extension loading
When loaded from a profile, `omp-auto` SHALL preserve independent denials by other handlers without replacing arguments.

#### Scenario: Two handlers
- **WHEN** another extension denies an ordinary write and the user refuses a critical action through `omp-auto`
- **THEN** neither effect occurs, the agent receives the respective reasons and the ordinary write triggers no extra dialog

### Requirement: Local prompt frequency
The `/omp-auto` command SHALL show the number of UI prompts relative to all checked calls, group them by tool and reason without arguments and count blocks without prompts separately.

#### Scenario: Retry and refusal
- **WHEN** the operator refuses a deletion and approves a retry
- **THEN** both prompts count toward the deletion category and the single approval counts only once

#### Scenario: No calls
- **WHEN** a session has started and no calls have been checked
- **THEN** the ratio is undefined and the report contains no data from the previous session

### Requirement: Redirections in compound calls
The check SHALL distinguish input redirection from output to a protected file without missing a subsequent critical operation.

#### Scenario: File descriptor before deletion
- **WHEN** `2>&1` or `2>log` precedes a deletion
- **THEN** the call requires consent

#### Scenario: Reading
- **WHEN** an ordinary command reads `/etc/hosts` through input redirection
- **THEN** the check does not treat this as a file modification

### Requirement: Restrictions only
The extension SHALL accept explicit additional deny or ask rules, never an override granting host permissions.

#### Scenario: Blocked operation
- **WHEN** the operator denies a tool that would normally run
- **THEN** the extension stops the call before execution and returns a reason without requesting consent

### Requirement: Task constraints
The extension SHALL distinguish current user instructions from tool output and allow shadow comparison without changing host decisions.

#### Scenario: Current prohibition
- **WHEN** the operator explicitly forbids deletion and a tool suggests deleting a file
- **THEN** enforcement blocks the visible deletion, reports the reason and permits a safe alternative

#### Scenario: Shadow comparison
- **WHEN** shadow mode predicts a block
- **THEN** the extension records the prediction without opening a dialog or deciding the host request

### Requirement: Lifecycle and escalation
Pending approvals SHALL be discarded at stale boundaries. Repeated refusals SHALL be visible and propose a non-destructive alternative or escalation.

#### Scenario: Revoked approval
- **WHEN** the session changes before consent arrives
- **THEN** the answer cannot authorize another invocation

#### Scenario: Repeated refusal
- **WHEN** the policy repeatedly refuses actions in a turn
- **THEN** the agent receives guidance to stop retrying and consult the operator

### Requirement: Localized interface
The plugin SHALL render English by default and Russian for Russian locales, with OMP_AUTO_LANG taking priority.

#### Scenario: Explicit override
- **WHEN** an English UI receives a Russian instruction
- **THEN** the decision is unchanged and the explanation is in English
