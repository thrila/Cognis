import { createContext, startTransition, useContext, useEffect, useState } from "react";
import { router, type Location } from "../platform/router.js";

/** Where the page on screen is. It follows the address once the next page is ready to show. */
export const Here = createContext<Location>(router.get());
export const useHere = (): Location => useContext(Here);

/** The page stays on screen while the next one's script loads, instead of a blank in between. */
export function useShownLocation(): Location {
  const [shown, setShown] = useState(router.get);
  useEffect(() => {
    const follow = (): void => startTransition(() => setShown(router.get()));
    follow();
    return router.subscribe(follow);
  }, []);
  return shown;
}
