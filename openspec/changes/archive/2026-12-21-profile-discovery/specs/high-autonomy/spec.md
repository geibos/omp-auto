## ADDED Requirements

### Requirement: Standard extension loading
When loaded from the profile, `omp-auto` SHALL respect independent denials from other handlers without replacing arguments.

#### Scenario: Two handlers
- **WHEN** another extension blocks an ordinary write and the user refuses a critical action through `omp-auto`
- **THEN** neither effect occurs, the agent receives the respective reasons and no extra dialog appears for the ordinary write
