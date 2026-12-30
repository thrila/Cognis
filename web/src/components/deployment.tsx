import { hasTarget } from "../domain/runway.js";
import type { ReactNode } from "react";
import type { Deployment, DeploymentDetail } from "../api/schemas.js";
import type { TradeMark } from "../domain/prices.js";
import { Corridor, type ToneLine } from "./corridor.js";
import type { PriceLevel } from "./price-chart.js";
import { Badge, Signed } from "./ui.js";

// What a deployment looks like, on the desk and in agent chat.

export const money = (v: string): string => `$${Math.abs(Number(v)).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
export const running = (d: Deployment): boolean => d.status === "active" || d.status === "stopping";
const pnl = (d: Deployment): string => (Number(d.equity) - Number(d.starting)).toFixed(2);

export const STATUS: Record<Deployment["status"], { label: string; tone: "accent" | "warn" | "neutral" | "gain" | "loss" }> = {
  active: { label: "Running", tone: "accent" },
  stopping: { label: "Stopping", tone: "warn" },
  stopped: { label: "Stopped", tone: "neutral" },
  passed: { label: "Passed", tone: "gain" },
  breached: { label: "Breached", tone: "loss" },
};

/** How a run stands. It blinks while the run is going. */
export const StatusBadge = (props: { status: Deployment["status"] }): ReactNode => (
  <Badge tone={STATUS[props.status].tone} live={props.status === "active"}>
    {STATUS[props.status].label}
  </Badge>
);

export function ModeBadge(props: { mode: Deployment["mode"] }): ReactNode {
  if (props.mode === "live") return <Badge tone="warn">Live evaluation</Badge>;
  return <Badge>{props.mode === "paper" ? "Paper" : "Sandbox"}</Badge>;
}

const linesOf = (d: Deployment): ToneLine[] => [
  ...(hasTarget(Number(d.starting), Number(d.floors.target)) ? [{ key: "target", label: "Target", value: Number(d.floors.target), tone: "target" as const }] : []),
  { key: "yours", label: "Your stop", value: Number(d.floors.drawdown), tone: "yours" },
  { key: "program", label: "Account ends", value: Number(d.floors.program_drawdown), tone: "program" },
];

/** How much of today's own loss allowance is left, 0 to 100. */
export function roomToday(d: Deployment): number {
  const all = Number(d.start_of_day) - Number(d.floors.daily);
  const left = Number(d.equity) - Number(d.floors.daily);
  return all <= 0 ? 0 : Math.round(Math.min(1, Math.max(0, left / all)) * 100);
}

export const PnlOf = (props: { d: Deployment }): ReactNode => <Signed value={pnl(props.d)} text={money(pnl(props.d))} />;

export const deskMarks = (orders: DeploymentDetail["orders"]): TradeMark[] =>
  orders.flatMap((o): TradeMark[] => {
    if (o.status !== "filled") return [];
    const side = o.side === "short" ? "short" : "long";
    if (o.kind === "open") return [{ at: o.created_at, kind: "in", side, text: side === "long" ? "Buy" : "Short" }];
    const good = !(o.pnl ?? "0").startsWith("-");
    return [{ at: o.created_at, kind: "out", side, text: o.pnl === null ? "Out" : `${good ? "+" : ""}${money(o.pnl)}`, good }];
  });
export const levelsOf = (p: DeploymentDetail["position"]): PriceLevel[] =>
  p === null ? [] : [{ name: "In", value: Number(p.entry), tone: "accent" }, { name: "Stop", value: Number(p.stop), tone: "loss" }, ...(p.take === null ? [] : [{ name: "Take", value: Number(p.take), tone: "gain" } as const])];

export function DeploymentFacts(props: { d: DeploymentDetail; height: number }): ReactNode {
  const { d } = props;
  const dayRatio = Number(d.floors.daily) / Number(d.start_of_day);
  const now = d.last === null ? [] : [{ at: d.last.at, equity: Number(d.equity), floor: Number(d.floors.daily) }];
  const saved = d.points.map((p) => ({ at: p.at, equity: Number(p.equity), floor: Number(p.start_of_day) * dayRatio }));
  const points = [...saved.filter((p) => now[0] === undefined || p.at < now[0].at), ...now];
  const facts: [string, ReactNode, string][] = [
    ["Equity", money(d.equity), `started at ${money(d.starting)}`],
    ["Room left today", `${String(roomToday(d))}%`, `your day stops at ${money(d.floors.daily)}`],
    ["Trades today", String(d.trades_today), `at most ${String(d.policy.max_trades_per_day)}`],
    ["Trading days", String(d.trading_days), `needs ${String(d.min_trading_days)}`],
  ];
  return (
    <>
      <Corridor points={points} lines={linesOf(d)} height={props.height} label={`Equity of ${d.name}: ${money(d.equity)}`} />

      <dl className="mt-6 grid grid-cols-2 gap-6 border-y border-border py-5 lg:grid-cols-4">
        {facts.map(([k, v, hint]) => (
          <div key={k}>
            <dt className="text-small text-text-2">{k}</dt>
            <dd className="text-sum font-semibold leading-8 num">{v}</dd>
            <dd className="text-small text-text-2">{hint}</dd>
          </div>
        ))}
      </dl>
    </>
  );
}
