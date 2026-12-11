import { api } from "../api/client.js";
import { resource } from "./data.js";

// Data hooks: each binds one endpoint to a cache key, and nothing else.

export const useRuns = resource((_k, signal) => api.runs(signal));
export const useRun = resource((id, signal) => api.run(id, signal));
export const useTimeline = resource((id, signal) => api.timeline(id, signal));
export const useExplain = resource((id, signal) => api.explain(id, signal));
export const useTapes = resource((_k, signal) => api.tapes(signal));
export const usePools = resource((_k, signal) => api.pools(signal));
export const useStrategies = resource((_k, signal) => api.strategies(signal));
export const useStrategy = resource((ref, signal) => api.strategy(ref, signal));
export const useScenarios = resource((_k, signal) => api.scenarios(signal));

export interface Names {
  /** "strat_x@2" -> "volume-breakout v2"; the reference itself until the list loads. */
  strategy: (ref: string) => string;
  /** "tape_x" -> "smoke"; the id itself until the list loads. */
  tape: (id: string) => string;
}

/** People read names, not ids: the names of strategies and tapes, from cached lists. */
export function useNames(): Names {
  const strategies = useStrategies("all");
  const tapes = useTapes("all");
  const s = strategies.state === "ready" ? strategies.data : [];
  const t = tapes.state === "ready" ? tapes.data : [];
  return {
    strategy: (ref) => {
      const [id, version] = ref.split("@");
      const hit = s.find((x) => x.id === id);
      return hit === undefined ? ref : `${hit.name}${version === undefined ? "" : ` v${version}`}`;
    },
    tape: (id) => t.find((x) => x.id === id)?.name ?? id,
  };
}
