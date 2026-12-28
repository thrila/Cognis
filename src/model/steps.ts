// One step of a strategy's log (SPEC.md "Strategy logs"): the shape every layer shares.

export const STEP_KINDS = ["signal", "decision", "order", "fill", "track", "limit", "note"] as const;
export type StepKind = (typeof STEP_KINDS)[number];

export interface LogStep {
  readonly kind: StepKind;
  /** In a few words: which signal, which decision, which limit. */
  readonly name: string;
  readonly text: string;
  readonly symbol: string | null;
  /** Open time of the bar it is about. */
  readonly bar: number | null;
  /** One trade's steps share this, from the bar of the signal that led to it. */
  readonly thread: string | null;
  readonly signals: readonly string[];
  readonly values: Readonly<Record<string, number>>;
}
export interface KeptStep extends LogStep {
  readonly id: number;
  readonly at: number;
  /** "cognis", or the agent that wrote it. */
  readonly by: string;
}

export const COGNIS = "cognis";
export const MAX_KEPT = 2_000;
