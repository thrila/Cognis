import { useSyncExternalStore } from "react";
import { SITE } from "../platform/site.js";

const never = (): (() => void) => () => undefined;

/** This site's own address, for what a person copies to their agent. */
export const useOrigin = (): string => useSyncExternalStore(never, () => window.location.origin, () => SITE);
