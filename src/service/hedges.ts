import { z } from "zod";
import { dayOf } from "../core/decide.js";
import { decodeState } from "../core/exec-state.js";
import { tooFar } from "../core/copy.js";
import { feeOn, SLIP_BPS } from "../core/guardrails.js";
import { accrue, atLimit, BETA_BARS, betaOf, carrying, closeHedge, coveredOf, fundingFor, hedgePnl, limitsOf, netOf, openHedge, planHedge, refusal, sharesOf, type Carried, type Covered, type Holding, type Net, type Side } from "../core/hedge.js";
import { closedCandles } from "../core/playbook.js";
import { appError, fail, ok, type Result } from "../model/errors.js";
import { bpsOf, notional, price, size, toFixed, usd } from "../model/fixed.js";
import { idSchema, newId, type IdSource } from "../model/ids.js";
import type { Clock } from "../platform/clock.js";
import type { HedgeRepository, HedgeRow, RunRow } from "../repository/hedges.js";
import { marksOf } from "./copies.js";
import { policyOf, programOf, type MarketData } from "./execution.js";
import type { MarketStore } from "./market-store.js";
import type { NotifyService } from "./notify.js";

// What a person holds across their running strategies, and one paper hedge against it (SPEC.md
// "Hedging"). Nothing this service is given can place an order, and opening or closing one is reached
// only from the web app's own routes (MN-HG-1).

const BTC = "BTC";
const STEP_MS = 30_000;
/** A position's own last price is no price at all after this long. */
const STALE_MS = 300_000;
/** How far the price may move between the offer the person saw and their yes. */
const DRIFT_BPS = 50;
const Dollars = z.string().regex(/^\d{1,15}(\.\d{1,6})?$/, "dollars, such as 125.50");
/** Decimal text the schemas below let through, as a whole number at so many places. */
const scaled = (text: string, places: number): bigint => {
  const [whole = "0", frac = ""] = text.split(".");
  return BigInt(`${whole}${frac.padEnd(places, "0")}`);
};
const Market = z.string().regex(/^[A-Z0-9]{2,20}$/, "a market symbol, such as BTC");
export const ExposureInput = z.strictObject({ market: Market.default(BTC), keep_pct: z.number().int().min(0).max(95).default(0) });
/** What the person said yes to, as it was shown to them. */
export const OpenHedgeInput = z.strictObject({ market: Market, side: z.enum(["long", "short"]), size: z.string().regex(/^\d{1,15}(\.\d{1,6})?$/), price: z.string().regex(/^\d{1,15}(\.\d{1,8})?$/), loss_limit_usd: Dollars });
export const HedgeRef = z.strictObject({ hedge: idSchema("hedge") });

export interface HedgeDeps {
  repo: HedgeRepository;
  data: Pick<MarketData, "live" | "markets">;
  store: Pick<MarketStore, "latest">;
  /** The funding rate now, percent per eight hours; a positive one is paid by longs. */
  funding: (symbol: string) => Promise<number>;
  clock: Clock;
  random: () => IdSource;
  notify: Pick<NotifyService, "system">;
  wake: () => void;
}

interface Position extends Holding {
  readonly run: RunRow;
  readonly trade: string;
  readonly symbol: string;
  readonly at: number;
}
const tradeKey = (symbol: string, bar: number): string => `${symbol}@${String(bar)}`;
/** The open trade of a run, as its key, or null when it is flat. */
const tradeOf = (stateJson: string, fallback: string): string | null => {
  const { open } = decodeState(stateJson).memory;
  return open === null ? null : tradeKey(open.symbol ?? fallback, open.bar);
};
const NOTE = "Paper only. A hedge can lose too: it takes some of the move away in both directions, costs fees and funding, and how a market moved with BTC before may not hold. Wallets you copy and Pump.fun tokens are not counted here.";

export class HedgeService {
  constructor(private readonly d: HedgeDeps) {}

  private async beta(symbol: string, btc: ReturnType<MarketStore["latest"]>): Promise<number | null> {
    if (symbol === BTC) return 10_000;
    const now = this.d.clock.now();
    try {
      const [mine, theirs] = await Promise.all([this.d.store.latest(symbol, "1h", BETA_BARS + 2, null), btc]);
      return betaOf(closedCandles(mine, "1h", now), closedCandles(theirs, "1h", now));
    } catch {
      return null;
    }
  }
  private readonly rate = async (symbol: string): Promise<bigint | null> => this.d.funding(symbol).then((r) => toFixed(r, 100_000_000n), () => null);

  private async held(userId: string, others: readonly string[]) {
    const btc = this.d.store.latest(BTC, "1h", BETA_BARS + 2, null);
    btc.catch(() => undefined);
    const runs = await this.d.repo.runs(userId);
    const open = runs.flatMap((run) => {
      const { memory, seen } = decodeState(run.stateJson);
      const t = memory.open;
      return t === null || seen === null ? [] : [{ run, trade: tradeKey(t.symbol ?? run.symbol, t.bar), symbol: t.symbol ?? run.symbol, side: t.side, value: notional(t.size, seen.price), at: seen.at }];
    });
    const symbols = [...new Set([...open.map((p) => p.symbol), ...others])];
    const betas = new Map(await Promise.all(symbols.map(async (s): Promise<[string, number | null]> => [s, await this.beta(s, btc)])));
    const all = open.map((p): Position => ({ ...p, betaBps: betas.get(p.symbol) ?? null }));
    return { paper: all.filter((p) => p.run.mode === "paper"), venue: all.filter((p) => p.run.mode !== "paper"), betas };
  }

  /** What a run holds and what its own guardrails have left, once its part of every hedge is counted. */
  private async room(run: Pick<RunRow, "id" | "programJson" | "policyJson" | "stateJson">, value: bigint): Promise<Covered> {
    const { seen } = decodeState(run.stateJson);
    const rules = programOf(run);
    const whole = rules.accountSize;
    const at = { starting: seen?.starting ?? whole, startOfDay: seen?.startOfDay ?? whole, equity: seen?.equity ?? whole, balance: seen?.balance ?? whole, status: "active" as const, dailyLocked: false, positions: [] };
    const { account, policy } = carrying(at, policyOf(run), await this.carriedBy(run.id));
    return coveredOf(value, account, rules, policy);
  }

  /** The trades on the side the hedge is against, with what their own guardrails have left (MN-HG-3). */
  private async covered(paper: readonly Position[], net: Net): Promise<{ p: Position; c: Covered }[]> {
    const side: Side = net.net > 0n ? "long" : "short";
    return Promise.all(paper.filter((p) => p.side === side).map(async (p) => ({ p, c: await this.room(p.run, p.value) })));
  }

  /** What every hedge that covered this run means for its guardrails, for the worker that steps it. */
  carriedBy = async (deploymentId: string): Promise<Carried[]> => {
    const today = dayOf(this.d.clock.now());
    return (await this.d.repo.carriedBy(deploymentId)).map((h) => ({ shareBps: h.shareBps, pnl: h.pnl, value: h.status === "open" ? notional(h.size, h.mark) : 0n, before: h.closedAt !== null && dayOf(h.closedAt) < today }));
  };

  private async hedgeView(h: HedgeRow) {
    const covers = await this.d.repo.covers(h.id);
    const over = covers.every((c) => !c.running || tradeOf(c.stateJson, c.trade.split("@")[0] ?? "") !== c.trade);
    const leaving = closeHedge(h, h.mark);
    return {
      hedge: h.id,
      label: "Simulated",
      status: h.status,
      reason: h.reason,
      symbol: h.symbol,
      side: h.side,
      size: size(h.size),
      value_usd: usd(notional(h.size, h.mark)),
      entry: price(h.entry),
      price: price(h.exit ?? h.mark),
      at: h.markedAt,
      pnl_usd: usd(h.pnl),
      funding_paid_usd: usd(h.funding),
      close_cost_usd: h.status === "closed" ? null : usd(h.pnl - leaving.pnl),
      loss_limit_usd: usd(h.lossLimit),
      covers: covers.map((c) => ({ deployment: c.deployment, trade: c.trade.split("@")[0] ?? "" })),
      /** What it was opened against has closed, so it is a position of its own now. */
      covered_closed: over,
      opened_at: h.openedAt,
      closed_at: h.closedAt,
    };
  }

  async list(userId: string): Promise<Result<unknown>> {
    return ok({ hedges: await Promise.all((await this.d.repo.list(userId)).map((h) => this.hedgeView(h))) });
  }

  async exposure(userId: string, i: z.output<typeof ExposureInput>): Promise<Result<unknown>> {
    const hedges = await this.d.repo.list(userId, 1);
    const open = hedges.find((h) => h.status === "open") ?? null;
    const { paper, venue, betas } = await this.held(userId, [i.market, ...(open === null ? [] : [open.symbol])]);
    const own: Holding[] = open === null ? [] : [{ side: open.side, value: notional(open.size, open.mark), betaBps: betas.get(open.symbol) ?? null }];
    const view = (positions: readonly Position[], more: readonly Holding[]) => {
      const n = netOf([...positions, ...more]);
      return {
        long_usd: usd(n.long),
        short_usd: usd(n.short),
        net_usd: usd(n.net),
        /** The BTC position that would move the same, from the last 30 days. */
        btc_usd: n.btc === null ? null : usd(n.btc),
        items: positions.map((p) => ({ deployment: p.run.id, name: p.run.name, mode: p.run.mode, symbol: p.symbol, side: p.side, value_usd: usd(p.value), beta: p.betaBps === null ? null : p.betaBps / 10_000, at: p.at })),
      };
    };
    const listed = await this.d.data.markets().catch(() => []);
    const wanted = [...new Set([BTC, ...paper.map((p) => p.symbol)])];
    return ok({
      at: this.d.clock.now(),
      paper: view(paper, own),
      venue: venue.length === 0 ? null : view(venue, []),
      hedge: open === null ? null : await this.hedgeView(open),
      offer: open === null && paper.length > 0 ? await this.offer(paper, betas.get(i.market) ?? null, i) : null,
      choices: wanted.filter((s) => listed.some((m) => m.symbol === s && m.tradable)),
      note: NOTE,
    });
  }

  private async offer(paper: readonly Position[], betaBps: number | null, i: z.output<typeof ExposureInput>) {
    const no = (why: string) => ({ ok: false as const, why: `No hedge: ${why}.` });
    if (paper.some((p) => this.d.clock.now() - p.at > STALE_MS)) return no("the price of something you hold has not been read for five minutes");
    const net = netOf(paper);
    const [marks, rate, covers] = await Promise.all([marksOf(this.d.data, this.d.clock, [i.market]), this.rate(i.market), this.covered(paper, net)]);
    const mark = marks.get(i.market);
    if (mark?.tradable !== true) return no(`${i.market} has no price to trade at now`);
    if (rate === null) return no("what its funding costs cannot be read now");
    const most = limitsOf(covers.map((x) => x.c));
    const plan = planHedge(net, betaBps, i.keep_pct * 100, mark.price, most.value);
    if ("refused" in plan) return no(plan.refused);
    const h = openHedge(plan.side, plan.size, mark.price, most.loss, 0);
    if (atLimit(h, mark.price)) return no("your guardrails have no room left for its cost");
    const after = netOf([...paper, { side: plan.side, value: plan.value, betaBps }]);
    const fees = h.feeOpen + feeOn(plan.value);
    return {
      ok: true as const,
      market: i.market,
      side: plan.side,
      size: size(plan.size),
      price: price(mark.price),
      value_usd: usd(plan.value),
      net_after_usd: usd(after.net),
      btc_after_usd: after.btc === null ? null : usd(after.btc),
      held_by: plan.heldBy,
      fees_usd: usd(fees),
      slippage_usd: usd(2n * bpsOf(plan.value, SLIP_BPS)),
      /** What a day costs at the rate now; below zero, it is paid to the hedge. */
      funding_day_usd: usd(fundingFor(plan.side, plan.value, rate, 86_400_000)),
      loss_limit_usd: usd(most.loss),
      covers: covers.map((x) => x.p.run.name),
    };
  }

  /** The person's yes to an offer, checked again on what they hold now (MN-HG-1, MN-HG-2). */
  async open(userId: string, i: z.output<typeof OpenHedgeInput>): Promise<Result<unknown>> {
    const no = (why: string): Result<never> => fail(appError("conflict", why, { fix: "look at the offer again: it is worked out afresh" }));
    // Read before anything it counts: a fill after this makes the write below fail.
    const fills = await this.d.repo.fills(userId);
    const [{ paper, betas }, marks, rate] = await Promise.all([this.held(userId, [i.market]), marksOf(this.d.data, this.d.clock, [i.market]), this.rate(i.market)]);
    const now = this.d.clock.now();
    const mark = marks.get(i.market);
    if (mark?.tradable !== true || rate === null) return no(`${i.market} cannot be priced now`);
    if (paper.some((p) => now - p.at > STALE_MS)) return no("the price of something you hold has not been read for five minutes");
    if (tooFar(mark.price, scaled(i.price, 8), DRIFT_BPS)) return no("the price has moved since you looked");
    const amount = scaled(i.size, 6);
    const value = notional(amount, mark.price);
    const net = netOf(paper);
    const why = refusal(net, { side: i.side, value, betaBps: betas.get(i.market) ?? null });
    if (why !== null) return no(`what you hold has changed: ${why}`);
    const covers = await this.covered(paper, net);
    const most = limitsOf(covers.map((x) => x.c));
    if (value > most.value) return no("your leverage limit leaves no space for it now");
    const shown = scaled(i.loss_limit_usd, 6);
    const h = openHedge(i.side, amount, mark.price, shown < most.loss ? shown : most.loss, now);
    if (atLimit(h, mark.price)) return no("your guardrails have no room left for its cost");
    const shares = sharesOf(covers.map((x) => x.c));
    const id = newId("hedge", this.d.random());
    const done = await this.d.repo.open(
      { ...h, id, userId, symbol: i.market, mark: mark.price, pnl: hedgePnl(h, mark.price), openedAt: now },
      covers.map((x, n) => ({ deployment: x.p.run.id, trade: x.p.trade, shareBps: shares[n] ?? 0 })),
      fills,
    );
    if (!done) return no("what you hold has changed, or a hedge is already open");
    this.d.wake();
    return ok({ hedge: id, label: "Simulated", note: `Open on paper. It closes when you close it, or by itself if it loses $${usd(h.lossLimit)} or a run it covers reaches its loss limit.` });
  }

  async close(userId: string, id: string): Promise<Result<unknown>> {
    const h = (await this.d.repo.list(userId)).find((x) => x.id === id);
    if (h === undefined) return fail(appError("not_found", "no such hedge", { path: "hedge" }));
    if (h.status === "closed") return fail(appError("conflict", "it is already closed", { path: "hedge" }));
    const mark = (await marksOf(this.d.data, this.d.clock, [h.symbol])).get(h.symbol);
    if (mark === undefined) return fail(appError("conflict", `${h.symbol} has no price to close at now`, { fix: "try again in a minute" }));
    const now = this.d.clock.now();
    const done = await this.end(accrueRow(h, mark.price, await this.rate(h.symbol), now), mark.price, now, "Closed by you.");
    return done === null ? fail(appError("conflict", "it changed at the same moment", { fix: "press close again" })) : ok({ hedge: id, label: "Simulated", pnl_usd: usd(done) });
  }

  /** Its result once closed, or null when someone else wrote first. */
  private async end(h: HedgeRow, mark: bigint, now: number, reason: string): Promise<bigint | null> {
    const out = closeHedge(h, mark);
    return (await this.d.repo.write(h, { funding: h.funding, fundedAt: h.fundedAt, mark, pnl: out.pnl, at: now, nextAt: now, told: h.told, end: { reason, exit: out.exit } })) ? out.pnl : null;
  }

  running = (): Promise<boolean> => this.d.repo.running();

  /** One look at every hedge that is due. One that throws does not hold up the others. */
  async tickDue(): Promise<void> {
    const rows = await this.d.repo.due(this.d.clock.now(), 40);
    for (let n = 0; n < rows.length; n += 5) await Promise.all(rows.slice(n, n + 5).map((r) => this.step(r).catch((e: unknown) => console.error(`hedges: ${r.id}: ${e instanceof Error ? e.message : "failed"}`))));
  }

  private async step(was: HedgeRow): Promise<void> {
    const [marks, rate, covers] = await Promise.all([marksOf(this.d.data, this.d.clock, [was.symbol]), this.rate(was.symbol), this.d.repo.covers(was.id)]);
    const now = this.d.clock.now();
    const mark = marks.get(was.symbol)?.price;
    const h = accrueRow(was, mark ?? was.mark, rate, now);
    const tell = (severity: "info" | "notable", title: string, body: string): Promise<unknown> => this.d.notify.system(h.userId, { source: "system", severity, title, body: `Simulated. ${body}`, links: {} }).catch(() => undefined);
    if (mark !== undefined && atLimit(h, mark)) {
      const pnl = await this.end(h, mark, now, `It lost $${usd(h.lossLimit)}, the most your guardrails had room for.`);
      if (pnl !== null) await tell("notable", `${h.symbol} hedge closed at its limit`, `It lost $${usd(-pnl)}. That counts toward the limits of the runs it covered.`);
      return;
    }
    // Its loss and a run's own come out of one limit: when that is used up, the hedge ends with it (MN-HG-3).
    if (mark !== undefined && (await Promise.all(covers.map((c) => this.room({ ...c, id: c.deployment }, 0n)))).some((c) => c.room <= 0n)) {
      const pnl = await this.end(h, mark, now, "A run it covers reached its loss limit.");
      if (pnl !== null) await tell("notable", `${h.symbol} hedge closed with its run`, `A run it covered reached its loss limit. The hedge made ${pnl < 0n ? "-" : ""}$${usd(pnl < 0n ? -pnl : pnl)}.`);
      return;
    }
    const over = covers.every((c) => !c.running || tradeOf(c.stateJson, c.trade.split("@")[0] ?? "") !== c.trade);
    const done = await this.d.repo.write(h, { funding: h.funding, fundedAt: h.fundedAt, mark: mark ?? h.mark, pnl: hedgePnl(h, mark ?? h.mark), at: mark === undefined ? h.markedAt : now, nextAt: now + STEP_MS, told: h.told || over, end: null });
    if (done && over && !h.told) await tell("notable", `Close your ${h.symbol} hedge?`, "What it covered has closed, so it is a trade of its own now. It stays open until you close it.");
  }
}
const accrueRow = (h: HedgeRow, mark: bigint, rate: bigint | null, now: number): HedgeRow => ({ ...h, ...accrue(h, mark, rate, now) });
