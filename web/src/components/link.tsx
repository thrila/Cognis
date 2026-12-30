import type { AnchorHTMLAttributes, MouseEvent, ReactNode } from "react";
import { router } from "../platform/router.js";

/** A link inside Cognis: it moves without loading the page again, and still opens in a new tab when asked to. */
export function Link({ to, onClick, ...rest }: { readonly to: string } & Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "href">): ReactNode {
  const go = (e: MouseEvent<HTMLAnchorElement>): void => {
    onClick?.(e);
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || (rest.target !== undefined && rest.target !== "_self")) return;
    e.preventDefault();
    router.go(to);
  };
  return <a {...rest} href={to} onClick={go} />;
}
