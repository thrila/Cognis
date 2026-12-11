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
