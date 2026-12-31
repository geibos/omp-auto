## ADDED Requirements

### Requirement: Verified stock handoffs
The extension SHALL use only matched operator text, trusted interactive answers and live delegated evidence to review an action. Neither a task description nor tool output may grant permission.

#### Scenario: Input with attachments or slash syntax
- **WHEN** an operator submits text with images or a leading slash
- **THEN** only matching text can be reviewed, never image bytes or an expanded template

#### Scenario: Operator answer
- **WHEN** a built-in form returns a verified selection
- **THEN** its answer is distinguished from the question; timeouts, cancellation and unverified results cannot grant consent

#### Scenario: Delegated action
- **WHEN** a child requests a tool
- **THEN** a live matching task may use the parent's operator evidence, but missing authority or an unanswered question cannot grant execution

### Requirement: Bounded stock review
The extension SHALL avoid redundant review work without removing explicit constraints or host checks, and report handoff causes without payloads.

#### Scenario: Context budget
- **WHEN** history grows
- **THEN** older evidence may constrain but never restore permission across a gap, and unrepresentable limits require a human

#### Scenario: Review economy
- **WHEN** a refusal is ambiguous
- **THEN** further assessment is bounded by the original deadline and cannot reverse a veto or a required confirmation

#### Scenario: Operator diagnostics
- **WHEN** the reviewer yields a decision to a person
- **THEN** the operator can see the cause without revealing the arguments
