## Decisions

A factory registers one handler via registerApprovalReviewer. The operator selects its exact absolute loaded path in autoReview.extension. Only active extensions qualify. The host supplies masked context, ordered routes, deadline, cancellation and a short-lived completion callback. The extension runs its own chain and policy. The host owns credentials, usage, cache, session identity, final veto, explicit rules and journal. A missing, invalid or obsolete handler cannot grant permission. Project config cannot opt in. Test the native and extension paths with the same local provider.

## Alternatives

Neither a tool_call handler before rewrites nor a second review at final dispatch replaces the broker. Do not automatically trust the first extension to register.
