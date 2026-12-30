import { z } from "zod";

// What to ask next, for each card (SPEC.md MN-LC-4): a button only puts these words in the chat, as
// the person's own message. The agent then does the work, or asks first, as it would for anything typed.

export interface Ask {
  readonly label: string;
  readonly text: string;
}
const Ref = /^play_[a-z0-9]{1,40}@[0-9]{1,6}$/;
const Run = /^dep_[a-z0-9]{1,40}$/;
const Playbook = z.object({ playbook: z.string().regex(Ref) });
const Phases = Playbook.extend({ phases: z.array(z.object({ name: z.string(), state: z.string() })), runs: z.array(z.object({ id: z.string().regex(Run), status: z.string(), mode: z.string() })) });
const Saved = z.object({ saved: Playbook });
const Runs = z.object({ deployment: z.string().regex(Run) });
const Detail = z.object({ id: z.string().regex(Run), status: z.string(), mode: z.string() });
const Proof = Playbook.extend({ result: z.object({ passed: z.boolean() }) });
const Look = z.object({ symbol: z.string().regex(/^[A-Z0-9]{1,16}$/), timeframe: z.string().regex(/^[0-9]{1,2}[mh]$/) });

const test = (p: string): Ask => ({ label: "Backtest it", text: `Backtest ${p}.` });
const tune = (p: string): Ask => ({ label: "Tweak its variables", text: `Optimise the variables of ${p} and show me which versions are not noise.` });
/** For a locked version: the same wish, on a new one. */
const next = (p: string): Ask => ({ label: "Make a new version", text: `Change the variables of ${p} in a new version and backtest that.` });
const prove = (p: string): Ask => ({ label: "Validate it", text: `Validate ${p}.` });
const paper = (p: string): Ask => ({ label: "Start on paper", text: `Start ${p} on paper.` });
const stop = (d: string): Ask => ({ label: "Stop it", text: `Stop ${d}.` });
const again = (d: string): Ask => ({ label: "Run it again", text: `Run ${d} again.` });
const look = (d: string): Ask => ({ label: "How is it doing?", text: `Show me ${d}.` });
const RUNNING = new Set(["active", "stopping"]);

export function asksFor(kind: string, data: unknown): readonly Ask[] {
  switch (kind) {
    case "phases": {
      const p = Phases.safeParse(data);
      if (!p.success) return [];
      const { playbook, phases, runs } = p.data;
      const now = phases.find((x) => x.state === "now")?.name;
      const on = runs.find((r) => RUNNING.has(r.status));
      if (on !== undefined) return [look(on.id), stop(on.id)];
      const over = runs.find((r) => r.mode !== "live");
      if (now === "paper") return over === undefined ? [paper(playbook), next(playbook)] : [again(over.id), next(playbook)];
      // Past test a version takes no more tests (MN-LP-3).
      return now === "test" ? [test(playbook), tune(playbook), prove(playbook)] : [next(playbook)];
    }
    case "variables": {
      const p = Saved.safeParse(data);
      return p.success ? [test(p.data.saved.playbook), tune(p.data.saved.playbook)] : [];
    }
    case "backtest": {
      const p = Playbook.safeParse(data);
      return p.success ? [tune(p.data.playbook), prove(p.data.playbook), { label: "Try a crash", text: `Run ${p.data.playbook} through a flash crash.` }] : [];
    }
    case "validation": {
      const p = Proof.safeParse(data);
      return p.success ? (p.data.result.passed ? [paper(p.data.playbook)] : [next(p.data.playbook)]) : [];
    }
    case "started": {
      const p = Runs.safeParse(data);
      return p.success ? [look(p.data.deployment), stop(p.data.deployment)] : [];
    }
    case "stopped": {
      const p = Runs.safeParse(data);
      return p.success ? [look(p.data.deployment), again(p.data.deployment)] : [];
    }
    case "deployment": {
      const p = Detail.safeParse(data);
      if (!p.success) return [];
      if (RUNNING.has(p.data.status)) return [stop(p.data.id)];
      return p.data.mode === "live" ? [] : [again(p.data.id)];
    }
    case "pattern": {
      const p = Look.safeParse(data);
      return p.success ? [{ label: "Alert me", text: `Alert me when that comes up on ${p.data.symbol}, ${p.data.timeframe} bars.` }, { label: "Build a strategy on it", text: "Write a strategy file on that pattern and backtest it." }] : [];
    }
    default:
      return [];
  }
}
