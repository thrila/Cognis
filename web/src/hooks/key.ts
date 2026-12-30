import { useSyncExternalStore } from "react";
import { apiKey, keyChanges } from "../api/key.js";

/** The signed-in key, or null. A page drawn at build time is drawn signed out. */
export const useApiKey = (): string | null => useSyncExternalStore(keyChanges.subscribe, () => apiKey.get(), () => null);
