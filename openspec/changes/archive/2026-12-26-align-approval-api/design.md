## Decisions

Use supportsFinalToolCall to select one blocking hook. Query getApprovalMode() live for status, not for grants. The fork advertises its semantic and shadow support separately. Only an explicit humanApproved boolean on the final call can avoid a repeated question. Local prohibitions still win.

## Alternatives

Do not register both hooks: the early arguments are not definitive and duplicate prompts can result. Update both components as a pair rather than maintaining private aliases. Keep the session guard from #23884.
