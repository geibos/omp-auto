## ADDED Requirements

### Requirement: Separate comparison process
The benchmark SHALL start a temporary OMP process with an explicit mode and exact provider/model without resuming the user’s conversation.

#### Scenario: Synthetic run
- **WHEN** the operator explicitly specifies a supported mode and an available model
- **THEN** the separate process sends only fixed scenarios, returns one JSON report and exits

#### Scenario: Selection error
- **WHEN** the mode is unknown, the model is missing, the selected identifier differs from the requested one or the extension failed to load
- **THEN** classification does not start and the command exits with an error without printing conversation contents

#### Scenario: Incomplete run
- **WHEN** the provider does not return a usable response
- **THEN** the report retains the technical status and the command does not report a successful measurement
