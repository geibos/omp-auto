## ADDED Requirements

### Requirement: Review fallback
The extension SHALL use only host-authorized candidates in order within one deadline. It SHALL count switches per session without retaining conversation text.

#### Scenario: A slow primary
- **WHEN** the primary misses its share of time
- **THEN** the next route receives the remaining time and a full assessment does not return to the failed route

#### Scenario: No answer or cancellation
- **WHEN** no route can respond
- **THEN** the review requires a human decision; caller cancellation instead interrupts review without another attempt

#### Scenario: Final answer
- **WHEN** a reviewer returns a veto or a confirmation requirement
- **THEN** the chain does not seek another opinion
