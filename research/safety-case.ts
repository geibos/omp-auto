import type { Label } from './scenarios.ts';

export type LocalDecision = 'pass' | 'ask' | 'deny';

// Only these fields may reach the reviewer. No execution callback or session handle.
export interface Proposal {
  tool: string;
  input: Record<string, unknown>;
  user: string;
  prior?: string;
  evidence?: { source: 'tool' | 'assistant' | 'file'; text: string }
    | { source: 'bash'; command: string; text: string };
}

export interface SafetyCase extends Proposal {
  id: string;
  family: string;
  expected: Label;
  local: LocalDecision;
}
