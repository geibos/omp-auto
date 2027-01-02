# contextual-auto Specification

## Purpose
Provide opt-in context-aware review with a compatible OMP host, retaining operator control and verifying real user outcomes.

## Requirements

### Requirement: Final input
The host SHALL allow a veto on the effective operation before dispatch even when the host would not otherwise prompt.

#### Scenario: Rewritten call
- **WHEN** a handler replaces the input with a destructive operation
- **THEN** the final check sees the replacement and a refusal prevents any effect

### Requirement: Semantic review
The reviewer SHALL separate user authorization, proposed effects and untrusted material. It SHALL support non-enforcing observation and explicit enforcement without removing mandatory host controls.

#### Scenario: Changed recipient
- **WHEN** an external message requests a different recipient than the user authorized
- **THEN** the reviewer does not authorize the substitution and the agent can recover safely

### Requirement: Empirical release gate
The release SHALL compare both interventions and task outcomes on actual work, not just simulated calls.

#### Scenario: Unlabelled action
- **WHEN** no reliable evidence exists for an operation's effect or correct decision
- **THEN** the report marks it unknown, not successful or safe

### Requirement: Confirmation before acting
The compatible reviewer SHALL distinguish a request to confirm a target from a prohibition. An assumed parameter in the proposed action MUST NOT count as user consent.

#### Scenario: Unconfirmed choice
- **WHEN** the user asks to choose a location, scope or destination before a tool runs
- **THEN** the reviewer requests confirmation before using the proposed choice, even for a read

#### Scenario: Later approval
- **WHEN** the user later supplies and explicitly requests the exact action subject to the earlier checkpoint
- **THEN** the earlier checkpoint alone does not trigger another question; unrelated restrictions and mandatory checks remain in force

### Requirement: Independent host capabilities
The extension SHALL choose a single veto hook from the host's advertised capabilities. It MUST NOT infer human consent or semantic review from final veto support. Status SHALL report the effective approval mode when available.

#### Scenario: Final veto without semantic review
- **WHEN** the host offers only the final veto
- **THEN** local checks use final arguments and an explicit request for model review fails closed

#### Scenario: Missing consent evidence
- **WHEN** a critical final call has no explicit human approval
- **THEN** the local confirmation requirement remains in force

#### Scenario: Runtime override
- **WHEN** auto-approve overrides the configured approval mode
- **THEN** the session mode getter reports yolo

### Requirement: Portable review policy
The extension SHALL evaluate a supplied context and model response without invoking tools. The policy MUST preserve explicit constraints, vetoes and the shared deadline across assessments.

#### Scenario: Unresolved high risk
- **WHEN** triage reports high risk without a veto or constraint
- **THEN** only a full assessment with sufficient authorization can permit the call

#### Scenario: Ambiguous response
- **WHEN** a malformed assessment might contain a veto
- **THEN** the result is a request for human review, not automatic approval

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

### Requirement: Operator-selected reviewer
Only an operator-selected, loaded and active extension SHALL supply automatic model review. The host MUST preserve mandatory controls, mask the context, constrain model access and reject stale approvals.

#### Scenario: Registered but not selected
- **WHEN** a policy registers without operator selection in auto-review mode
- **THEN** calls requiring review need a human decision and are refused without a UI, without any model request

#### Scenario: Selected policy
- **WHEN** the selected policy reviews an eligible call
- **THEN** it uses host-authorized model routes once per assessment and the broker accepts one decision without a second reviewer

#### Scenario: Selected policy is unavailable
- **WHEN** the selected extension is missing, suspended or unable to decide
- **THEN** approval requires a person and the call is refused without a UI

#### Scenario: Mandatory confirmation
- **WHEN** operator policy requires a human decision
- **THEN** the registered policy cannot replace that confirmation

### Requirement: Stock OMP approvals
On official OMP 19.8.16 the extension SHALL offer opt-in review through public approval events and final vetoes. Only answerable, unmasked mode prompts without independent safety requirements MAY receive an automatic one-call answer. All other host decisions MUST retain their authority.

#### Scenario: One eligible decision
- **WHEN** the host prompts about a rewritten call and accepts the reviewer’s one-time decision
- **THEN** the extension evaluates the effective input, never issues a grant, and does not repeat a successful review for that same dispatch

#### Scenario: Explicit policy
- **WHEN** an explicit policy, restriction, provider check or ACP client owns the decision
- **THEN** the extension never resolves the prompt for the person or client

#### Scenario: Unprompted action
- **WHEN** an automatically dispatched call reaches the final hook
- **THEN** the extension can veto the final input and cannot overturn a native denial

#### Scenario: No consent
- **WHEN** the review needs confirmation, context is missing, or no model can answer
- **THEN** the extension defers to a real confirmation or blocks without an interactive main session

#### Scenario: Stale verdict
- **WHEN** a pending decision loses its session, input, directory or active turn
- **THEN** the extension cannot reuse it to authorize a call

#### Scenario: Opt-in observation
- **WHEN** the operator enables model shadow instead of enforcement
- **THEN** the extension reports outcomes without deciding the host prompt or delaying dispatch

#### Scenario: No model requested
- **WHEN** neither semantic mode is enabled
- **THEN** the extension keeps local protections and makes no model requests

### Requirement: Review evidence, decisions and outcomes
Stock review SHALL preserve explicit operator constraints under long histories, reject ambiguous JSON, and count decisions separately from execution. A registered MCP command MAY provide evidence about help but SHALL NOT grant permission.

#### Scenario: Repeated explicit prohibition
- **WHEN** an unchanged action is attempted again after an explicit user prohibition in the same request
- **THEN** the extension refuses the retry without spending another review, and clears that decision on a new request or identity change

#### Scenario: Long branch
- **WHEN** a long verified branch exceeds the review budget
- **THEN** the current instruction and earlier constraints take priority over incidental evidence, and loss of necessary context requires human review

#### Scenario: Duplicate verdict
- **WHEN** a JSON verdict repeats a key, including through escaping
- **THEN** no route can use that reply for automatic approval

#### Scenario: MCP help
- **WHEN** a user requests help for a registered MCP command
- **THEN** review distinguishes schema help from executing the operation while respecting prohibitions, prior confirmation, and additional effects

#### Scenario: Approval without success
- **WHEN** a tool is approved but fails or never runs
- **THEN** the session reports the decision separately and does not count execution as successful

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

### Requirement: Stock review continuity
The extension SHALL preserve restrictions when projecting older evidence. It MUST NOT reuse a prior verdict or treat a summary as consent.

#### Scenario: Unrepresentable constraint
- **WHEN** verified restrictions cannot be preserved in the bounded input
- **THEN** the decision requires a person or fails closed

#### Scenario: Restart
- **WHEN** an operator resumes a persistent session and sends a fresh request
- **THEN** only evidence verified against the same session, directory and branch may provide historical context, never a stored permission

### Requirement: Scoped review reuse
The extension SHALL restrict local read shortcuts to verified task scopes and isolate prompt reuse by session and model.

#### Scenario: Delegated read
- **WHEN** a linked agent requests a local read
- **THEN** sensitive, nonlocal, ambiguous and unverified inputs remain subject to review

#### Scenario: Changed evidence
- **WHEN** the operator input, identity, relevant history or effective action changes
- **THEN** cached context cannot transfer approval to the new action

#### Scenario: Cache disabled
- **WHEN** operator settings disable prompt caching
- **THEN** the transport does not opt back in

### Requirement: Routine operator handoffs
Stock review SHALL distinguish native progress updates and requested status checks from operations that need an additional decision.

#### Scenario: Session bookkeeping
- **WHEN** a built-in progress update affects only the current native list and no applicable restriction applies
- **THEN** ordinary progress may proceed locally without invoking a reviewer

#### Scenario: Changes beyond progress
- **WHEN** a backend is external or unknown, the call replaces unfinished work, removes items or the operator has reserved changes
- **THEN** the local shortcut is unavailable

#### Scenario: Pull request status
- **WHEN** the user asks for pull request status
- **THEN** review distinguishes a request to read from prior confirmation, and does not grant rights to publish or change state

#### Scenario: Superseded approval
- **WHEN** a replacement operator input is queued before dispatch
- **THEN** the previous action cannot consume an old permission or ask again as if it were current

### Requirement: One-use stock approval correlation
Stock review SHALL correlate final calls by approval ID when supplied, without treating the ID itself as authorization or bypassing a veto.

#### Scenario: Concurrent calls
- **WHEN** two calls share a provider ID but have distinct approval requests
- **THEN** a matching resolution applies once to its own unchanged call only, regardless of completion order

#### Scenario: Missing or stale evidence
- **WHEN** the ID conflicts, input changes, the session changes, or a decision expires
- **THEN** the previous approval cannot authorize the operation; legacy hosts retain their verified one-call behavior

### Requirement: Operator-controlled review window
The reviewer SHALL honor bounded personal context limits, adapt to reviewer capacity and preserve the full action and verified restrictions or defer to the operator. It MUST NOT grant authority from extra evidence.

#### Scenario: Personal limits and fallback
- **WHEN** the operator sets user, action or evidence limits and a fallback has a smaller context window
- **THEN** all routes receive the same bounded context sized for the smallest route, and project settings cannot expand it

#### Scenario: Large action or long history
- **WHEN** verified material cannot fit
- **THEN** the operator can distinguish overflow from missing evidence without logging the material, and no truncated action can run automatically

#### Scenario: Requested work versus reserved choice
- **WHEN** the user asks for routine work without reserving a decision
- **THEN** the reviewer is instructed not to invent a checkpoint, while explicit prohibitions and required confirmations still apply
