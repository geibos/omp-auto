## ADDED Requirements

### Requirement: Localized interface
The plugin SHALL render English by default and Russian for Russian locales, with OMP_AUTO_LANG taking priority.

#### Scenario: Explicit override
- **WHEN** an English UI receives a Russian instruction
- **THEN** the decision is unchanged and the explanation is in English
