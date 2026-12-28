import { useMemo, useState, type ReactNode } from "react";
import type { Pool, Tape } from "../api/schemas.js";
import { PriceChart } from "../components/price-chart-lazy.js";
import { Failure, Skeleton } from "../components/ui.js";
import { tokenPrice } from "../domain/browse.js";
import { shortUsd } from "../domain/hunt.js";
import { isSynthetic, pairLabel } from "../domain/tapes.js";
import { Segmented } from "../components/controls.js";
import type { Bar } from "../domain/prices.js";
import { useTapePrices } from "../hooks/queries.js";

type Of = "price" | "liquidity";
const OF = [
  { value: "price", label: "Price" },
  { value: "liquidity", label: "Liquidity" },
] as const;

/** A pool as it was recorded, second by second, on any tape it is on. */
export function PoolChart(props: { pool: Pool; tapes: readonly Tape[] }): ReactNode {
  const { pool } = props;
  const on = props.tapes.filter((t) => t.pools.includes(pool.pool));
  const [tape, setTape] = useState(pool.tape);
  const [of, setOf] = useState<Of>("price");
  const res = useTapePrices(`${pool.pool} ${tape}`);
  const points = res.state === "ready" ? res.data.points : null;
  const bars = useMemo(() => (points ?? []).map(([at, price, liquidity]): Bar => { const v = of === "price" ? price : liquidity; return [at, v, v, v, v]; }), [points, of]);
  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-center gap-3">
        <Segmented<Of> label="Show" value={of} options={OF} change={setOf} />
        {on.length < 2 ? null : (
          <select aria-label="Tape" className="field !w-auto" value={tape} onChange={(e) => setTape(e.target.value)}>
            {on.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        )}
      </div>
      {res.state === "loading" ? <Skeleton className="h-64 w-full" /> : null}
      {res.state === "error" ? <Failure what="This pool's prices" error={res.error} retry={res.retry} /> : null}
      {res.state === "ready" ? <PriceChart title={pairLabel(pool) ?? "Pool"} look="line" format={of === "price" ? tokenPrice : shortUsd} bars={bars} height={260} source={`${on.some((t) => t.id === tape && isSynthetic(t.started_at)) ? "Made up for testing" : "Recorded from CoinGecko"}, a reading every ${String(res.data.tick_seconds)} s. The newest ${String(bars.length)} readings.`} summary={`${String(bars.length)} readings of the pool's ${of}.`} /> : null}
    </div>
  );
}
