## ADDED Requirements

### Requirement: Local prompt frequency
The `/omp-auto` command SHALL show the number of UI requests relative to all checked calls, group requests by tool and reason without arguments, and count blocks without a prompt separately.

#### Scenario: Retry and refusal
- **WHEN** the operator rejects a deletion and allows a retry
- **THEN** both requests count under deletion and the single approval counts only once

#### Scenario: No calls
- **WHEN** a session has started and the extension has not checked any calls
- **THEN** the ratio is undefined and the report contains no data from the previous session
