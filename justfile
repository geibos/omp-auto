export OPENSPEC_TELEMETRY := "0"

check: typecheck probe tui
    openspec validate --all --strict

typecheck:
    npm run typecheck

probe:
    npm test

tui:
    node research/tui.ts

# Keep the PTY in the foreground process and report the paired release comparison.
release-check: typecheck
    node --test research/critical.test.ts research/compound.test.ts research/intent.test.ts research/rules.test.ts research/lifecycle.test.ts research/language.test.ts research/startup.test.ts
    node --test --test-isolation=none research/auto-tui.test.ts
    OMP_AUTO_COMPARE=1 node --test --test-isolation=none research/auto.test.ts
    node research/latency.ts
    openspec validate --all --strict
