import { z } from "zod";
import { api } from "../api/client.js";
import { apiKey } from "../api/key.js";
import { scenarioLabel } from "../domain/runs.js";
import { together } from "../domain/together.js";
import { resource, type Resource } from "./data.js";
import { useEffect } from "react";
import type { InboxItem } from "../api/schemas.js";

// Data hooks: each binds one endpoint to a cache key, and nothing else.

const InspectKey = z.object({ draft: z.unknown(), symbol: z.string() });

export const useRuns = resource((_k, signal) => api.runs(signal));
export const useRun = resource((id, signal) => api.run(id, signal));
export const useTimeline = resource((id, signal) => api.timeline(id, signal));
export const useExplain = resource((id, signal) => api.explain(id, signal));
export const useTapes = resource((_k, signal) => api.tapes(signal));
export const usePools = resource((_k, signal) => api.pools(signal));
export const useStrategies = resource((_k, signal) => api.strategies(signal));
export const useStrategy = resource((ref, signal) => api.strategy(ref, signal));
export const useScenarios = resource((_k, signal) => api.scenarios(signal));

/** Keyed "perp nvid" or "token bonk": what to list, and what was typed. */
export const useAssets = resource((key, signal) => {
  const at = key.indexOf(" ");
  return api.assets(key.slice(0, at), key.slice(at + 1), signal);
});
/** Keyed by the file, its values and the market, as JSON. */
export const useInspection = resource((key, signal) => {
  const { draft, symbol } = InspectKey.parse(JSON.parse(key));
  return api.inspect(draft, symbol, signal);
});
export const useLog = resource((run, signal) => api.log(run, signal));
export const useOrderBook = resource((symbol, signal) => api.orderBook(symbol, signal));
/** Keyed "pool tape_x". */
export const useTapePrices = resource((key, signal) => {
  const [pool = "", tape = ""] = key.split(" ");
  return api.tapePrices(pool, tape, signal);
});
export const useMyAssets = resource((_k, signal) => api.myAssets(signal));

export const usePrograms = resource((_k, signal) => api.programs(signal));
export const useMarkets = resource((_k, signal) => api.markets(signal));
export const useLanguage = resource((_k, signal) => api.language(signal));
export const usePlaybooks = resource((_k, signal) => api.playbooks(signal));
export const usePlaybook = resource((ref, signal) => api.playbook(ref, signal));
/** Keyed "play_x@1 squire": one version on one tier. */
export const useReadiness = resource((key, signal) => {
  const [ref = "", program = ""] = key.split(" ");
  return api.readiness(ref, program, signal);
});
export const useHistory = resource((id, signal) => api.history(id, signal));
export const useTest = resource((id, signal) => api.test(id, signal));
export const useDeployments = resource((_k, signal) => api.deployments(signal));
export const useDeployment = resource((id, signal) => api.deployment(id, signal));
/** Keyed "SOL 1h 300" or "SOL 1h 300 1790000000000": bars, and where they end. "levels" at the end asks for the day's levels too. */
export const useChart = resource((key, signal) => {
  const parts = key.split(" ");
  const levels = parts.at(-1) === "levels";
  const [symbol = "", timeframe = "", bars = "300", to] = levels ? parts.slice(0, -1) : parts;
  return api.chart({ symbol, timeframe, bars: Number(bars), ...(to === undefined ? {} : { to: Number(to) }), ...(levels ? { levels } : {}) }, signal);
});
const SetupKey = z.object({ symbol: z.string(), timeframe: z.string(), side: z.enum(["long", "short"]), way: z.enum(["bounce", "break"]), marks: z.array(z.number()).min(1), level: z.string().optional(), exits: z.object({ room: z.number(), reward: z.number(), hold: z.number() }).optional() });
export type SetupAsk = z.infer<typeof SetupKey>;
/** Keyed by what is circled and which level was picked, as JSON. */
export const useSetup = resource((key, signal) => {
  const { symbol, timeframe, side, way, marks, level, exits } = SetupKey.parse(JSON.parse(key));
  return api.readSetup({ symbol, timeframe, marks: marks.map((time) => ({ time, side })), way, ...exits, ...(level === undefined ? {} : { level }) }, signal);
});
export const useHunts = resource((_k, signal) => api.hunts(signal));
export const useHunt = resource((id, signal) => api.hunt(id, signal));
export const useStored = resource((_k, signal) => api.stored(signal));
export const useBoard = resource((_k, signal) => api.board(signal));
export const useMine = resource((_k, signal) => api.mine(signal));
export const useVenues = resource((_k, signal) => api.venues(signal));
export const usePromos = resource((_k, signal) => api.promos(signal));
export const useProfile = resource((_k, signal) => api.profile(signal));
/** Keyed by when it was set, so a new picture is asked for. */
export const useMyPicture = resource((_at, signal) => api.myPicture(signal));
export const useCurves = resource((_k, signal) => api.curves(signal));
export const usePerson = resource((handle, signal) => api.person(handle, signal));
export const usePortfolio = resource((_k, signal) => api.portfolio(signal));
/** Keyed "BTC 50": the market to hedge in, and how much of the net to keep. */
export const useExposure = resource((key, signal) => {
  const [market = "BTC", keep = "0"] = key.split(" ");
  return api.exposure(market, Number(keep), signal);
});
export const useHedges = resource((_k, signal) => api.hedges(signal));
export const useVenueAccount = resource((id, signal) => api.venueAccount(id, signal));
export const useConnections = resource((_k, signal) => api.connections(signal));

export const useAlerts = resource((_k, signal) => api.alerts(signal));
/** Keyed by the market, the bars and the pattern, as JSON. */
export const usePatternLook = resource((key, signal) => api.lookFor(JSON.parse(key), signal));
export const useChannels = resource((_k, signal) => api.channels(signal));
/** The agents that have connected with this account's keys. */
export const useAgents = resource((_k, signal) => api.agents(signal));
/** Keyed by the number of days, today among them. Days are UTC, as the totals are. */
export const useGrowth = resource((days, signal) => {
  const now = Date.now();
  const day = 24 * 60 * 60_000;
  return api.growth((Math.floor(now / day) - Number(days) + 1) * day, now, signal);
});
export const usePushState = resource((_k, signal) => api.push(signal));

// Home, the bell and the toasts all show the inbox: they ask once between them. Not cancelled with one of them.
const inboxAsk = together<Awaited<ReturnType<typeof api.inbox>>>(1_000, () => Date.now());
const useInboxOnce = resource(() => inboxAsk.ask(apiKey.get() ?? "", () => api.inbox()));
const inboxHeard = new Set<() => void>();
/** Something in the inbox changed here: every place that shows it asks again. */
export const inboxChanged = (): void => {
  inboxAsk.forget();
  for (const f of inboxHeard) f();
};
const look = (): void => {
  if (document.visibilityState === "visible") inboxChanged();
};
// The service worker says when a push lands, so an open app shows it at once (public/sw.js).
const pushed = (e: MessageEvent<unknown>): void => {
  if (e.data === "inbox") inboxChanged();
};
let looking = 0;
/** One clock for everything that shows the inbox, running while something does. */
const hearInbox = (f: () => void): (() => void) => {
  const worker = "serviceWorker" in navigator ? navigator.serviceWorker : null;
  if (inboxHeard.size === 0) {
    looking = window.setInterval(look, 30_000);
    document.addEventListener("visibilitychange", look);
    worker?.addEventListener("message", pushed);
  }
  inboxHeard.add(f);
  return () => {
    inboxHeard.delete(f);
    if (inboxHeard.size > 0) return;
    window.clearInterval(looking);
    document.removeEventListener("visibilitychange", look);
    worker?.removeEventListener("message", pushed);
  };
};
/** The inbox, asked for again twice a minute while the page can be seen. */
export function useInbox(): Resource<InboxItem[]> {
  const inbox = useInboxOnce("all");
  const again = inbox.state === "ready" ? inbox.refresh : inbox.state === "error" ? inbox.retry : null;
  useEffect(() => (again === null ? undefined : hearInbox(again)), [again]);
  return inbox;
}

export interface Names {
  /** "strat_x@2" -> "volume-breakout v2"; the reference itself until the list loads. */
  strategy: (ref: string) => string;
  /** "tape_x" -> "smoke"; the id itself until the list loads. */
  tape: (id: string) => string;
  /** "calm" -> "Calm", "scn_x@1" -> "Pump then rug v1"; the reference itself until the list loads. */
  scenario: (ref: string) => string;
}

/** People read names, not ids: the names of strategies and tapes, from cached lists. */
export function useNames(): Names {
  const strategies = useStrategies("all");
  const tapes = useTapes("all");
  const scenarios = useScenarios("all");
  const saved = scenarios.state === "ready" ? scenarios.data.saved : [];
  const s = strategies.state === "ready" ? strategies.data : [];
  const t = tapes.state === "ready" ? tapes.data : [];
  return {
    strategy: (ref) => {
      const [id, version] = ref.split("@");
      const hit = s.find((x) => x.id === id);
      return hit === undefined ? ref : `${hit.name}${version === undefined ? "" : ` v${version}`}`;
    },
    tape: (id) => t.find((x) => x.id === id)?.name ?? id,
    scenario: (ref) => {
      const [id, version] = ref.split("@");
      const hit = saved.find((x) => x.id === id);
      return hit === undefined ? scenarioLabel(ref) : `${hit.name}${version === undefined ? "" : ` v${version}`}`;
    },
  };
}
