import type { ReactNode } from "react";
import { PageHead } from "../components/controls.js";
import { CheckFile } from "./Record.js";

/** Runs a backtest someone sent you again, on the prices stored here. */
export function CheckPage(): ReactNode {
  return (
    <div className="screen">
      <PageHead title="Check a backtest">Somebody sent you a result? Run it again and see if it is real.</PageHead>
      <CheckFile />
    </div>
  );
}
