## 1. Implementation and verification
- [x] 1.1 `src/critical.ts`: classify dangerous operations from visible input; `research/critical.test.ts`: cover safe and dangerous combinations.
- [x] 1.2 `src/auto.ts`: one-time choice on `tool_call`, state and cancellation; `research/auto.test.ts`: verify through RPC and file effects.
- [x] 1.3 Test terminal startup with a single extension without changing the working profile. Describe how to enable the mode, its limitations and how to roll back.
