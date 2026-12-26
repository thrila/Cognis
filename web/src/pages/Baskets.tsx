import { useState, type ReactNode } from "react";
import { FlaskConical, Play, Plus, Trash2 } from "lucide-react";
import { BasketView } from "../components/basket.js";
import { Link } from "../components/shell.js";
import { Stage } from "../components/stage.js";
import { Button, cx, Failure, IconButton, Loading } from "../components/ui.js";
import { useBasket } from "../hooks/actions.js";
import { usePlaybooks, usePrograms } from "../hooks/queries.js";

// Baskets: several playbooks by weight, with a loss floor that cuts them back as it gets near.

interface Leg {
  playbook: string;
  weight: number;
}
const even = (legs: readonly Leg[]): Leg[] => legs.map((l, i) => ({ ...l, weight: Math.floor(100 / legs.length) + (i < 100 % legs.length ? 1 : 0) }));

export function BasketsPage(): ReactNode {
  const list = usePlaybooks("all");
  const programs = usePrograms("all");
  const [picked, setPicked] = useState<Leg[] | null>(null);
  const [loss, setLoss] = useState(4);
  const [lean, setLean] = useState(10);
  const [program, setProgram] = useState("squire");
  const { test, start, result, started } = useBasket();
  if (list.state === "loading") return <Loading label="Loading your playbooks" />;
  if (list.state === "error") return <Failure what="Your playbooks" error={list.error} retry={list.retry} />;
  const all = list.data.map((p) => ({ ref: `${p.id}@${String(p.version)}`, label: `${p.name}, ${p.symbol}` }));
  const legs = picked ?? even(all.slice(0, 2).map((p) => ({ playbook: p.ref, weight: 0 })));
  const total = legs.reduce((sum, l) => sum + l.weight, 0);
  const unused = all.find((p) => !legs.some((l) => l.playbook === p.ref));
  const body = { legs: legs.map((l) => ({ playbook: l.playbook, weight_pct: l.weight })), max_loss_pct: loss, multiplier: lean, program };
  const fresh = result !== null && result.key === JSON.stringify(body);
  const put = (i: number, next: Partial<Leg>): void => setPicked(legs.map((l, j) => (j === i ? { ...l, ...next } : l)));
  if (all.length === 0)
    return (
      <div className="screen">
        <Stage
          seed={4}
          title="Baskets are made of playbooks."
          actions={
            <Button kind="primary" size="large" icon={Plus} href="/app/playbooks">
              Choose a playbook
            </Button>
          }
        >
          Save one or two first. Then mix them here and set how much the mix may lose.
        </Stage>
      </div>
    );
  return (
    <div className="grid lg:min-h-full lg:grid-cols-[400px_minmax(0,1fr)]">
      <form
        className="space-y-6 border-b border-border bg-surface p-4 lg:border-r lg:border-b-0 lg:p-6"
        onSubmit={(e) => {
          e.preventDefault();
          void test.run(body);
        }}
      >
        <fieldset>
          <legend className="mb-2 text-[14px] font-semibold">What is in it</legend>
          <ul className="space-y-2">
            {legs.map((l, i) => (
              <li key={i} className="grid grid-cols-[1fr_76px_auto] items-center gap-2">
                <select aria-label={`Playbook ${String(i + 1)}`} className="field" value={l.playbook} onChange={(e) => put(i, { playbook: e.target.value })}>
                  {all
                    .filter((p) => p.ref === l.playbook || !legs.some((x) => x.playbook === p.ref))
                    .map((p) => (
                      <option key={p.ref} value={p.ref}>
                        {p.label}
                      </option>
                    ))}
                </select>
                <input aria-label={`Weight ${String(i + 1)}, percent`} type="number" min={5} max={100} step={1} required className="field num" value={l.weight} onChange={(e) => put(i, { weight: Number.isInteger(e.target.valueAsNumber) ? e.target.valueAsNumber : 0 })} />
                <IconButton icon={Trash2} label="Take it out" disabled={legs.length === 1} onClick={() => setPicked(even(legs.filter((_, j) => j !== i)))} />
              </li>
            ))}
          </ul>
          <div className="mt-2 flex items-center justify-between gap-3">
            {unused === undefined || legs.length >= 5 ? <span /> : (
              <Button kind="ghost" icon={Plus} onClick={() => setPicked(even([...legs, { playbook: unused.ref, weight: 0 }]))}>
                Add another
              </Button>
            )}
            <span className={cx("text-[13px] num", total === 100 ? "text-text-2" : "text-loss")}>{total === 100 ? "100%" : `${String(total)}%, has to be 100%`}</span>
          </div>
        </fieldset>
        <label className="block">
          <span className="flex justify-between text-[14px]">
            <b className="font-semibold">Most it should lose</b> <span className="num">{loss}%</span>
          </span>
          <input type="range" className="mt-2 w-full accent-[var(--accent-line)]" min={1} max={6} step={0.5} value={loss} onChange={(e) => setLoss(e.target.valueAsNumber)} />
        </label>
        <label className="block">
          <span className="flex justify-between text-[14px]">
            <b className="font-semibold">How hard it leans in</b> <span className="num">{lean}x</span>
          </span>
          <input type="range" className="mt-2 w-full accent-[var(--accent-line)]" min={1} max={20} step={1} value={lean} onChange={(e) => setLean(e.target.valueAsNumber)} />
          <span className="mt-1 block text-[13px] text-text-2">It invests {lean} times the distance to the floor. Higher stays in longer, and is easier to push through the floor in one jump.</span>
        </label>
        <label className="block">
          <span className="mb-1 block text-[13px] text-text-2">Account size and limits</span>
          <select className="field" value={program} onChange={(e) => setProgram(e.target.value)}>
            {(programs.state === "ready" ? programs.data.programs : [{ id: "squire", name: "Squire", account_size: "5000" }]).map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}, ${Number(p.account_size).toLocaleString("en-US")}
              </option>
            ))}
          </select>
        </label>
        <div>
          <Button kind="primary" type="submit" icon={FlaskConical} busy={test.busy} disabled={total !== 100}>
            {test.busy ? "Testing" : "Test the basket"}
          </Button>
          {test.error === null ? null : (
            <p role="alert" className="mt-2 text-loss">
              {test.error.message} {test.error.fix ?? ""}
            </p>
          )}
        </div>
      </form>
      <div className="min-w-0 p-4 pb-16 lg:p-8">
        {result === null ? (
          <div className="flex h-full min-h-[280px] flex-col justify-center">
            <h1 className="display max-w-md text-[28px] leading-8">Several strategies, one line they should not cross.</h1>
            <p className="mt-3 max-w-md text-[15px] leading-6 text-text-2">You set the floor. As the basket falls towards it, less of it stays invested; as it climbs away, more goes back in.</p>
          </div>
        ) : (
          <div className={cx("space-y-8", !fresh && "opacity-60")}>
            {fresh ? null : (
              <p role="status" className="text-warn">
                You changed the basket. This is the last test.
              </p>
            )}
            <BasketView basket={result.data} />
            <section aria-labelledby="bs-h" className="card p-5">
              <h2 id="bs-h" className="text-[17px] font-semibold">
                Put it on paper
              </h2>
              <p className="mt-1 max-w-xl text-text-2">Each playbook starts as its own paper account, risking its share of the basket. They stop on their own limits; the floor across all of them is only in the test above for now.</p>
              <div className="mt-4">
                <Button kind="primary" icon={Play} busy={start.busy} disabled={!fresh} onClick={() => void start.run(body)}>
                  Start on paper
                </Button>
              </div>
              {start.error === null ? null : (
                <p role="alert" className="mt-2 text-loss">
                  {start.error.message} {start.error.fix ?? ""}
                </p>
              )}
              {started === null ? null : (
                <p role="status" className="mt-3">
                  {started.started.length} started.{" "}
                  <Link to="/app/desk" className="link-accent">
                    See them on the desk
                  </Link>
                  {started.refused.length === 0 ? "" : `. ${String(started.refused.length)} did not: ${started.refused.map((r) => r.why).join("; ")}`}
                </p>
              )}
            </section>
          </div>
        )}
      </div>
    </div>
  );
}
