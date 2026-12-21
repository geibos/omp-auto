export OPENSPEC_TELEMETRY := "0"

check: typecheck probe tui
    openspec validate --all --strict

typecheck:
    npm run typecheck

probe:
    npm test

tui:
    node research/tui.ts
