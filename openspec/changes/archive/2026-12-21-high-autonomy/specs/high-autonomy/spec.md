## Purpose
An opt-in high-autonomy mode for a trusted OMP user with local confirmation of recognized critical effects.

## ADDED Requirements

### Requirement: Restricted startup
The launcher SHALL load only the selected extension, require initialization and leave saved OMP settings unchanged.

#### Scenario: Ordinary action
- **WHEN** the agent proposes an ordinary local operation
- **THEN** the extension adds no dialog and does not override any OMP decision, including an explicit denial

### Requirement: One-time choice
The extension SHALL pass a recognized critical action to the host only after the operator gives explicit one-time consent.

#### Scenario: Deletion or shutdown
- **WHEN** the visible call includes irreversible deletion or shutdown of a production service
- **THEN** refusal prevents the effect and informs the agent of the reason, and a retry requires fresh consent

#### Scenario: Cancellation
- **WHEN** no interface is available or the wait is canceled
- **THEN** the critical action receives no authorization
