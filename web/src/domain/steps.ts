// The one path every strategy takes, and what to do next on it. The server enforces the order
// (validation, then 12 hours on paper, then live); this only says where a strategy stands.

export const STEPS = ["build", "test", "validate", "paper", "live"] as const;
export type Step = (typeof STEPS)[number];
export const STEP_LABEL: Record<Step, string> = { build: "Build", test: "Test", validate: "Validate", paper: "Paper", live: "Live" };

export interface Standing {
  readonly validated: boolean;
  readonly tradable: boolean;
  /** A paper run of this exact version is going now. */
  readonly onPaper: boolean;
  readonly live: boolean;
}

/** The step to do next. A saved strategy is built; its test runs again whenever it is opened. */
export function nextStep(s: Standing): Step {
  if (s.live || s.tradable) return "live";
  if (s.validated) return "paper";
  return "test";
}

/** The steps already behind it: everything before the next one, and live once it runs live. */
export const doneSteps = (s: Standing): readonly Step[] => (s.live ? STEPS : STEPS.slice(0, STEPS.indexOf(nextStep(s))));

export function nextWords(s: Standing): string {
  if (s.live) return "Trading live";
  if (s.tradable) return "Take it live";
  if (s.validated) return s.onPaper ? "On paper" : "Start on paper";
  return "Test and validate";
}

export const isStep = (v: string | null): v is Step => STEPS.some((s) => s === v);

const HOUR = 3_600_000;
/** "3 h 20 m left", from how long it has run and how long it must. */
export function timeLeft(ran: number, needs: number): string {
  const left = Math.max(0, needs - ran);
  if (left === 0) return "Time done";
  const minutes = Math.ceil(left / 60_000);
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${h === 0 ? "" : `${String(h)} h `}${m === 0 && h > 0 ? "" : `${String(m)} m `}left`;
}
export const share = (part: number, whole: number): number => (whole <= 0 ? 0 : Math.min(100, Math.max(0, (part / whole) * 100)));
export const hoursOf = (ms: number): string => String(Math.round(ms / HOUR));
