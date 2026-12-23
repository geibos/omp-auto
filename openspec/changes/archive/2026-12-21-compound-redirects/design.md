## Decisions
Handle local redirections in the existing tokenizer and keep heredoc parsing separate. Generate only syntax strings with a known risk class.

## Risks / Trade-offs
We test a subset of the syntax without emulating a shell.
