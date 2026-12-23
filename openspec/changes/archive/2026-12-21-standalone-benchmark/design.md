## Decisions

Run the installed OMP directly through RPC with `--no-session`, a clean working directory and an explicit list of extensions. Do not replace the main process or reload its code. Use the selected provider’s standard credentials. Verify the extension handshake before sending the single command. Do not print the RPC stream, provider errors or arbitrary model text.

## Risks / Trade-offs

Do not use this setup for automatic approval. A live call consumes quota. The benchmark cannot fully control the transport’s built-in retries. Checking the model does not certify the actual external route. Tests use only a temporary profile with loopback.
