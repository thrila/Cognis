import type { ReactNode } from "react";
import { newStrategy, TRADED, VENUE_NAME } from "../domain/venue.js";
import type { Traded } from "../domain/venue.js";
import { Link } from "./shell.js";

/** Which venue a new strategy is for. Each has its own rules, so choosing another starts that one. */
export function VenueSwitch(props: { at: Traded }): ReactNode {
  return (
    <nav aria-label="Venue" className="venue-switch">
      {TRADED.map((v) => (
        <Link key={v} to={newStrategy(v)} current={v === props.at}>
          {VENUE_NAME[v]}
          <span>{v === "garuda" ? "Prop firm account" : v === "phoenix" ? "Perps, on paper" : "New Solana tokens"}</span>
        </Link>
      ))}
    </nav>
  );
}
