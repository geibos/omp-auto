## Decisions

Remove the native parser, prompt and fallback loop. Keep the broker, transport and result integrity checks. Never accept the first registered policy by default. Require human approval on missing selection and refuse without UI. Test equivalent outcomes against the previous host at cfeeb60c5d. Test both selected and unselected sessions with an isolated provider.

## Alternatives

Bundling the extension in the host would reintroduce a release dependency. Keeping a second implementation would require every rule change twice.
