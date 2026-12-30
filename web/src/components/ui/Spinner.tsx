import type { ReactNode } from "react";

// The one sign for "working on it": the logo's hexagon, with its lime part running round. It takes the size of
// what it is in, and the colour of the words there.

const HEXAGON = "M12 2.2 20.5 7.1V16.9L12 21.8 3.5 16.9V7.1Z";

export function Spinner(props: { size?: number; className?: string }): ReactNode {
  const { size = 16, className = "" } = props;
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeLinejoin="round" className={`spinner ${className}`}>
      <path d={HEXAGON} />
      <path d={HEXAGON} pathLength={100} />
    </svg>
  );
}
