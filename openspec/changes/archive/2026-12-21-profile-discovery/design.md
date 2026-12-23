## Decisions
Repeat the RPC scenario with automatic discovery of two extensions in a separate HOME. The other handler blocks one ordinary write and lets the rest through unchanged. Check the reason and the state of the files.

## Risks / Trade-offs
Normal startup can proceed if an extension fails and allows another handler to change the input. Keep the strict launch option for isolation. Check side effects only on synthetic data.
