import { besideOf, closedCandles, usesOf, type Others, type Playbook } from "../core/playbook.js";
import { booked, decide, heldSymbol, opened, signalOf, type Action, type MarketView, type Memory } from "../core/decide.js";
import { decodeState, encodeState, type ExecState } from "../core/exec-state.js";
import { carrying, type Carried } from "../core/hedge.js";
import type { BookView } from "../core/book.js";
import { applyLimits, paperClose, paperOpen, rollDay, viewPaper } from "../core/paper.js";
import type { Policy } from "../core/guardrails.js";
import { step as logged, threadOf } from "../core/step-log.js";
import type { LogStep } from "../model/steps.js";
import { newId } from "../model/ids.js";
import { BAR_MS, type AccountView, type Candle, type ProgramRules, type Timeframe } from "../model/venue.js";
import { VENUE_TIMEOUT_MS, VenueError, type VenueKey } from "../platform/garuda.js";
import type { DeploymentRow, EventRow, OrderEnd, OrderRow, StepWrite } from "../repository/execution.js";
import { parseKey, playbookOf, sizedPolicy, programOf, price, sealedFor, usd, type ExecutionDeps } from "./execution.js";

// The worker that trades. tickDue() claims each due deployment for one step: read the account
// and the closed bars, ask decide(), act, write, release.
//
// Never twice (MN-EX-3): a venue order is written as 'sending' in the same batch that checks the
// lease and that the deployment is still active, and only then sent, once. If no clear answer
// comes back the row stays 'sending', and a later step reads the account to learn what happened;
// it never sends that order again. A lease outlasts every request a step can make.

export const LEASE_MS = 90_000;
/** After an unclear answer, wait this long before reading the account for the outcome. */
export const SETTLE_MS = 30_000;
const IN_TRADE_MS = 15_000;
const FLAT_MS = 60_000;
const POINT_MS = 300_000;
const MAX_REJECTIONS = 3;
const TELL_AFTER_FAILURES = 5;

export type ExecutorDeps = Omit<ExecutionDeps, "wake" | "refCode" | "reads" | "pumpLive"> & { token: () => string; /** A market's order book, for files that ask for it. */ depth?: (symbol: string) => Promise<BookView>; /** What the hedges that covered a run mean for its limits. */ hedges?: (deploymentId: string) => Promise<readonly Carried[]> };
type Seen = MarketView & { readonly book: BookView | null };
/** What one step reads: the markets it may act on, and the closed bars of every one the file looks at. */
interface Read {
  readonly markets: Seen[];
  readonly others: Others;
}

type Tell = { severity: "info" | "notable" | "urgent"; title: string; body: string };
interface Ctx {
  d: DeploymentRow;
  token: string;
  playbook: Playbook;
  rules: ProgramRules;
  policy: Policy;
  /** Its part of each hedge that covered it (MN-HG-3). */
  hedges: readonly Carried[];
  /** When this worker's lease ends. */
  until: number;
  /** The state as last written in this step. */
  saved: ExecState;
  /** Steps to keep with the next write (MN-LG-3). */
  log: LogStep[];
}
type Opening = Extract<Action, { kind: "open" }>;
type Closing = Extract<Action, { kind: "close" }>;
type Fill = { price: bigint; account: AccountView };
/** The shortest bar Garuda has: the freshest price it gives. */
const FINEST: Timeframe = "5m";

/** Someone else's strategy, followed: its trades are shown, never its signals or notes (MN-LG-5). */
function hushed(p: Playbook): Playbook {
  if (p.kind === "rules") return p;
  const { script } = p;
  return {
    ...p,
    script: {
      ...script,
      read: (...a) => {
        const { act } = script.read(...a);
        return { act: act.kind === "go" ? { kind: "go", ask: { ...act.ask, because: [] } } : act, signals: [], notes: [] };
      },
      checks: () => [],
    },
  };
}

const signed = (v: bigint): string => `${v < 0n ? "-" : "+"}$${usd(v < 0n ? -v : v)}`;

export class Executor {
  constructor(private readonly x: ExecutorDeps) {}

  running = (): Promise<boolean> => this.x.repo.anyRunning();

  /** Steps every due deployment. One that throws does not hold up the others. */
  async tickDue(limit = 40): Promise<number> {
    const ids = await this.x.repo.due(this.x.clock.now(), limit);
    for (let i = 0; i < ids.length; i += 5) await Promise.all(ids.slice(i, i + 5).map((id) => this.tick(id).catch((e: unknown) => console.error(`executor: ${id}: ${e instanceof Error ? e.message : "failed"}`))));
    return ids.length;
  }

  async tick(id: string): Promise<void> {
    const now = this.x.clock.now();
    const token = this.x.token();
    const d = await this.x.repo.claim(id, token, now, now + LEASE_MS);
    if (d === null) return;
    const row = await this.x.repo.playbooks.runnable(d.userId, d.playbookId, d.playbookVersion, d.mode);
    if (row === null) throw new Error("its playbook is missing");
    const state = decodeState(d.stateJson);
    const c: Ctx = { d, token, playbook: row.userId === d.userId ? playbookOf(row) : hushed(playbookOf(row)), rules: programOf(d), policy: sizedPolicy(d), hedges: d.mode === "paper" ? ((await this.x.hedges?.(d.id)) ?? []) : [], until: now + LEASE_MS, saved: state, log: [] };
    try {
      await (d.mode === "paper" ? this.paper(c, state) : this.venue(c, state));
    } catch (e) {
      await this.failed(c, c.saved, e);
    }
  }

  private event = (kind: EventRow["kind"], text: string): EventRow => ({ at: this.x.clock.now(), kind, text });

  /** Writes a step; tells the person only once it is written. */
  private async write(c: Ctx, state: ExecState, w: Omit<StepWrite, "stateJson" | "wasActive">, tell: Tell | null = null): Promise<boolean> {
    const log = c.log;
    c.log = [];
    const done = await this.x.repo.write(c.d.id, c.token, this.x.clock.now(), { ...w, log, stateJson: encodeState(state), wasActive: c.d.status === "active" });
    if (done) c.saved = state;
    if (done && tell !== null) {
      const mode = c.d.mode === "live" ? "Live evaluation" : "Simulated";
      await this.x.notify.system(c.d.userId, { source: "system", severity: tell.severity, title: tell.title.slice(0, 80), body: `${mode}. ${tell.body}`.slice(0, 500), links: {} }).catch(() => undefined);
    }
    return done;
  }

  private async failed(c: Ctx, state: ExecState, e: unknown): Promise<void> {
    // `state` is what was last written, so a bar already acted on stays acted on.
    if (!(e instanceof VenueError)) console.error(`executor: ${c.d.id}: ${e instanceof Error ? e.message : "failed"}`);
    const why = e instanceof VenueError ? e.message : e instanceof Error && e.name === "TimeoutError" ? "Garuda did not answer in time" : "Garuda could not be reached";
    if (e instanceof VenueError && (e.status === 401 || e.status === 403)) {
      await this.end(c, state, "stopped", `Garuda refused the key (${why}).${state.memory.open === null ? "" : " A trade is still open at Garuda: check it there."}`, "urgent");
      return;
    }
    const failures = state.failures + 1;
    const tell = failures === TELL_AFTER_FAILURES;
    const wait = Math.min(300_000, IN_TRADE_MS * 2 ** Math.min(failures - 1, 5));
    await this.write(
      c,
      { ...state, failures },
      { release: this.x.clock.now() + wait, ...(tell ? { events: [this.event("unreachable", why)] } : {}) },
      tell ? { severity: "urgent", title: `${c.playbook.name}: cannot reach Garuda`, body: `${why}. ${state.memory.open === null ? "No trade is open." : "A trade is open. Cognis cannot manage it until Garuda answers."}` } : null,
    );
  }

  private async end(c: Ctx, state: ExecState, status: "stopped" | "passed" | "breached", reason: string, severity: Tell["severity"] = "notable", events: EventRow[] = []): Promise<void> {
    const title = status === "passed" ? "target reached" : status === "breached" ? "limit breached" : "stopped";
    await this.write(c, state, { events: [...events, this.event("halted", reason)], end: { status, reason }, release: 0 }, { severity, title: `${c.playbook.name}: ${title}`, body: reason });
  }

  private seen = (state: ExecState, a: AccountView, price: bigint, why: string): ExecState => ({
    ...state,
    failures: 0,
    seen: { at: this.x.clock.now(), price, equity: a.equity, balance: a.balance, startOfDay: a.startOfDay, starting: a.starting, why },
  });

  /** A stopping deployment comes straight back, to finish; the rest wait for prices to move. */
  private nextAt = (c: Ctx, m: Memory): number => this.x.clock.now() + (c.d.status === "stopping" ? 0 : m.open === null && m.resting === null ? FLAT_MS : IN_TRADE_MS);

  /**
   * The part both kinds of account share: decide on this account, and do everything except
   * trade. Returns the order to place, or null when the step is finished.
   */
  private async judge(c: Ctx, state: ExecState, account: AccountView, { markets, others }: { readonly markets: readonly MarketView[]; readonly others: Others }): Promise<{ state: ExecState; act: Opening | Closing; events: EventRow[]; bar: number; price: bigint } | null> {
    const { playbook, rules, policy, d } = c;
    const now = this.x.clock.now();
    const held = heldSymbol(playbook, state.memory);
    /** The market an action is about: its price, and its last closed bar. */
    const on = (symbol: string): { bar: number; price: bigint } => {
      const m = markets.find((k) => k.symbol === symbol) ?? markets[0];
      return { bar: m?.closed.at(-1)?.time ?? 0, price: m?.price ?? 0n };
    };
    const { bar, price } = on(held ?? playbook.symbol);

    if (d.status === "stopping") {
      const own = account.positions.find((p) => p.symbol === held && p.side === state.memory.open?.side);
      const after = this.seen(state, account, price, "Stopping.");
      if (own === undefined) {
        const left = account.positions.length > 0 ? " The account has a position Cognis did not open; it was left alone." : "";
        await this.end(c, after, "stopped", `Stopped by you.${left}`);
        return null;
      }
      return { state: after, act: { kind: "close", reason: "requested", size: own.size, why: "You stopped the deployment." }, events: [], bar, price };
    }

    const under = carrying(account, policy, c.hedges);
    const step = decide({ playbook, rules, policy: under.policy, markets, others, account: under.account, memory: state.memory, now, log: true, look: true });
    const { action } = step;
    c.log.push(...step.log);
    const next = this.seen({ ...state, memory: step.memory }, account, price, action.why);
    const events: EventRow[] = [];
    if (state.failures >= TELL_AFTER_FAILURES) events.push(this.event("recovered", "Garuda is answering again."));
    if (step.ended !== null) events.push(this.event("closed", `The trade was closed at Garuda: ${signed(step.ended.pnl)}.`));
    if (step.paused !== null) events.push(this.event("paused", `${step.paused} No new trades until 00:00 UTC.`));
    if (action.kind === "halt") {
      await this.end(c, next, action.outcome, action.why, action.outcome === "breached" ? "urgent" : "notable", events);
      return null;
    }
    if (action.kind === "hold") {
      const point = now - state.lastPoint >= POINT_MS ? { at: now, equity: account.equity.toString(), startOfDay: account.startOfDay.toString() } : null;
      const tell: Tell | null =
        step.ended !== null
          ? { severity: "notable", title: `${playbook.name}: trade closed ${signed(step.ended.pnl)}`, body: `${held ?? playbook.symbol}, closed at Garuda.` }
          : step.paused !== null
            ? { severity: "notable", title: `${playbook.name}: paused for the day`, body: step.paused }
            : null;
      await this.write(c, point === null ? next : { ...next, lastPoint: now }, { events, point, release: this.nextAt(c, step.memory) }, tell);
      return null;
    }
    return { state: next, act: action, events, ...(action.kind === "open" ? on(action.symbol) : { bar, price }) };
  }

  /**
   * The markets this step needs: the open trade's, or the whole universe when flat. A market that
   * cannot be read is left out while another can; with none, the step fails and is tried again.
   */
  private async markets(c: Ctx, state: ExecState): Promise<Read> {
    const { playbook } = c;
    const held = heldSymbol(playbook, state.memory);
    const listed = await this.x.data.markets();
    const wanted = held === null ? playbook.universe : [held];
    const read = await Promise.allSettled(
      wanted.map(async (symbol): Promise<Seen> => {
        const candles = await this.x.data.live(symbol, playbook.timeframe, playbook.lookback);
        const market = listed.find((m) => m.symbol === symbol);
        const last = candles.at(-1);
        if (last === undefined || market === undefined) throw new VenueError(502, `Garuda has no ${symbol} prices`);
        const closed = closedCandles(candles, playbook.timeframe, this.x.clock.now());
        // Asked only when a bar is about to be judged. Not asked is null, which refuses a trade (MN-LO-5).
        const due = held === null && (usesOf(playbook).book || usesOf(playbook).facts) && (closed.at(-1)?.time ?? -1) > (state.memory.judged[symbol] ?? -1);
        const book = due ? await this.book(symbol) : null;
        return { symbol, maxLeverage: market.maxLeverage, tradable: market.tradable, closed, price: await this.priceNow(symbol, playbook.timeframe, last), book };
      }),
    );
    const got = read.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
    const failed = read.find((r) => r.status === "rejected");
    if (got.length === 0 && failed !== undefined) throw failed.reason;
    const beside = besideOf(playbook).filter((s) => !wanted.includes(s));
    // One that cannot be read is left out: the file waits for it, and an open trade keeps its stop.
    const more = await Promise.allSettled(beside.map(async (s): Promise<[string, Candle[]]> => [s, closedCandles(await this.x.data.live(s, playbook.timeframe, playbook.lookback), playbook.timeframe, this.x.clock.now())]));
    return { markets: got, others: new Map([...got.map((m): [string, readonly Candle[]] => [m.symbol, m.closed]), ...more.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []))]) };
  }

  /**
   * The price now (MN-EX-10). Garuda sometimes leaves out the bar that is still forming, and the last one it has then closed
   * up to a whole bar ago: hours, on 4h. A 5m bar is asked for instead. A closed market has none newer, and keeps its last.
   */
  private async priceNow(symbol: string, timeframe: Timeframe, last: Candle): Promise<bigint> {
    if (last.time + BAR_MS[timeframe] > this.x.clock.now() || timeframe === FINEST) return last.close;
    const fine = (await this.x.data.live(symbol, FINEST)).at(-1);
    return fine !== undefined && fine.time >= last.time + BAR_MS[timeframe] ? fine.close : last.close;
  }

  private book = async (symbol: string): Promise<BookView | null> => (this.x.depth === undefined ? null : this.x.depth(symbol).catch(() => null));

  private orderRow(c: Ctx, state: ExecState, act: Opening | Closing, account: AccountView, bar: number, status: OrderRow["status"], extra: Partial<Pick<OrderRow, "price" | "pnl">> = {}): OrderRow {
    const now = this.x.clock.now();
    return {
      id: newId("ord", this.x.random()),
      deploymentId: c.d.id,
      kind: act.kind,
      side: act.kind === "open" ? act.side : (state.memory.open?.side ?? "long"),
      size: act.size.toString(),
      stop: act.kind === "open" ? act.stop.toString() : null,
      take: act.kind === "open" ? (act.take?.toString() ?? null) : null,
      reason: act.why,
      balanceBefore: account.balance.toString(),
      bar,
      status,
      price: extra.price ?? null,
      pnl: extra.pnl ?? null,
      note: null,
      createdAt: now,
      settledAt: status === "sending" ? null : now,
    };
  }

  /** What a filled order changes: the memory, the event, the message and the order's own row. */
  private filled(c: Ctx, state: ExecState, kind: "open" | "close", why: string, bar: number, balanceBefore: bigint, f: Fill): { state: ExecState; event: EventRow; tell: Tell; price: string; pnl: string | null } {
    const { playbook } = c;
    const now = this.x.clock.now();
    const at = `$${price(f.price)}`;
    const filledAt = { price: Number(f.price) / 1e8 };
    if (kind === "open") {
      const symbol = state.memory.asked?.symbol ?? playbook.symbol;
      const own = f.account.positions.find((p) => p.symbol === symbol);
      const memory = opened(state.memory, playbook, { size: own?.size ?? 0n, entry: f.price }, bar, balanceBefore, now);
      c.log.push(logged("fill", "opened", `Opened a ${memory.open?.side ?? "trade"} at ${at}.`, { symbol, bar, thread: threadOf(symbol, memory.open === null ? bar : signalOf(memory.open)), signals: memory.open?.because ?? [], values: { ...filledAt, size: Number(own?.size ?? 0n) / 1e6 } }));
      return { state: this.seen({ ...state, memory, rejections: 0, lastPoint: now }, f.account, f.price, why), event: this.event("opened", `Opened a ${memory.open?.side ?? "trade"} on ${symbol} at ${at}. ${why}`), tell: { severity: "info", title: `${playbook.name}: opened ${symbol} ${memory.open?.side ?? ""}`, body: `At ${at}. ${why}` }, price: f.price.toString(), pnl: null };
    }
    const symbol = heldSymbol(playbook, state.memory) ?? playbook.symbol;
    const done = booked(state.memory, playbook, f.account.balance, bar, now);
    const pnl = done?.pnl ?? 0n;
    const was = state.memory.open;
    c.log.push(logged("fill", "closed", `Closed at ${at}: ${signed(pnl)}.`, { symbol, bar, thread: was === null ? null : threadOf(symbol, signalOf(was)), signals: was?.because ?? [], values: { ...filledAt, pnl: Number(pnl) / 1e6 } }));
    return {
      state: this.seen({ ...state, memory: done?.memory ?? state.memory, rejections: 0, lastPoint: now }, f.account, f.price, why),
      event: this.event("closed", `Closed at ${at}: ${signed(pnl)}. ${why}`),
      tell: { severity: "notable", title: `${playbook.name}: trade closed ${signed(pnl)}`, body: `${symbol} at ${at}. ${why}` },
      price: f.price.toString(),
      pnl: pnl.toString(),
    };
  }

  private async paper(c: Ctx, state: ExecState): Promise<void> {
    if (state.paper === null) throw new Error("a paper deployment without its account");
    const read = await this.markets(c, state);
    const { markets } = read;
    // What the open trade is worth. With none open the price changes nothing.
    const mark = markets.find((m) => m.symbol === state.paper?.position?.symbol)?.price ?? markets[0]?.price ?? 0n;
    const now = this.x.clock.now();
    const book = applyLimits(rollDay(state.paper, now), c.rules, mark);
    const account = viewPaper(book, c.rules, mark);
    const j = await this.judge(c, { ...state, paper: book }, account, read);
    if (j === null) return;
    // On paper the fill is Cognis's own, so the order and its result are one write.
    const r = j.act.kind === "open" ? (j.act.limit === undefined ? paperOpen(book, j.act, j.price, now) : paperOpen(book, j.act, j.act.limit, now, 0)) : paperClose(book, mark, now);
    if (r === null) {
      await this.write(c, j.state, { events: j.events, release: this.nextAt(c, j.state.memory) });
      return;
    }
    const f = this.filled(c, { ...j.state, paper: r.account }, j.act.kind, j.act.why, j.bar, book.balance, { price: r.fill.price, account: viewPaper(r.account, c.rules, j.price) });
    const order = this.orderRow(c, state, j.act, account, j.bar, "filled", { price: f.price, pnl: f.pnl });
    const written = await this.write(c, f.state, { order, events: [...j.events, f.event], point: { at: now, equity: (f.state.seen?.equity ?? 0n).toString(), startOfDay: account.startOfDay.toString() }, release: this.nextAt(c, f.state.memory) }, f.tell);
    // Refused because a stop arrived during this step: nothing was applied, so hand it back now.
    if (!written) await this.write(c, j.state, { release: now });
  }

  private async venue(c: Ctx, state: ExecState): Promise<void> {
    const key = await this.keyOf(c);
    if (key === null) {
      await this.end(c, state, "stopped", "The connection's key could not be opened. Add it again.", "urgent");
      return;
    }
    let account = await this.x.venue.account(key);
    if (account.id !== c.d.venueAccount || (c.d.mode === "live" ? account.mode !== "connected" || account.stage !== "evaluation" : account.mode !== "sandbox")) {
      await this.end(c, state, "stopped", "Garuda no longer reports the account this deployment was started on.", "urgent");
      return;
    }

    let now = state;
    const pending = await this.x.repo.inFlight(c.d.id);
    if (pending !== null) {
      if (this.x.clock.now() < pending.createdAt + SETTLE_MS) {
        await this.write(c, state, { release: pending.createdAt + SETTLE_MS });
        return;
      }
      // Read again: the first read may be from before the order had settled.
      account = await this.x.venue.account(key);
      now = await this.reconcile(c, state, pending, account);
    }

    const read = await this.markets(c, now);
    const markets = read.markets.map((m) => ({ ...m, price: account.positions.find((p) => p.symbol === m.symbol)?.mark ?? m.price }));
    const j = await this.judge(c, now, account, { ...read, markets });
    if (j === null) return;
    const order = this.orderRow(c, now, j.act, account, j.bar, "sending");
    const about = j.act.kind === "open" ? { symbol: j.act.symbol, bar: j.bar, thread: threadOf(j.act.symbol, j.bar) } : { symbol: heldSymbol(c.playbook, now.memory), bar: j.bar };
    c.log.push(logged("order", `${j.act.kind} sent`, `Sent an order to ${j.act.kind} to Garuda.`, { ...about, values: { size: Number(j.act.size) / 1e6 } }));
    // The intent. False means the lease is lost or the deployment is stopping: send nothing.
    if (!(await this.write(c, j.state, { order, events: j.events }))) {
      await this.write(c, now, { release: this.x.clock.now() });
      return;
    }
    // The lease must outlast the request, or another worker could be reading the account already.
    if (this.x.clock.now() + VENUE_TIMEOUT_MS >= c.until) {
      await this.write(c, j.state, { settle: { id: order.id, status: "lost", price: null, pnl: null, note: "Not sent: the step ran out of time." }, release: this.x.clock.now() });
      return;
    }
    const symbol = j.act.kind === "open" ? j.act.symbol : (heldSymbol(c.playbook, now.memory) ?? c.playbook.symbol);
    const buying = (order.side === "long") === (j.act.kind === "open");
    const r = await this.x.venue.order(key, { symbol, side: buying ? "buy" : "sell", size: j.act.size, reduceOnly: j.act.kind === "close", stop: j.act.kind === "open" ? j.act.stop : null, take: j.act.kind === "open" ? j.act.take : null }, order.id);
    if (r.kind === "unknown") {
      await this.write(c, { ...j.state, failures: j.state.failures + 1 }, { release: this.x.clock.now() + SETTLE_MS });
      return;
    }
    if (r.kind === "rejected") {
      await this.rejected(c, j.state, order, r.reason);
      return;
    }
    const s = this.settled(c, j.state, order, r.account, j.price);
    await this.write(c, s.state, { settle: s.end, events: s.events, point: { at: this.x.clock.now(), equity: r.account.equity.toString(), startOfDay: r.account.startOfDay.toString() }, release: this.nextAt(c, s.state.memory) }, s.tell);
  }

  private async keyOf(c: Ctx): Promise<VenueKey | null> {
    if (this.x.vault === null || c.d.connectionId === null) return null;
    const row = await this.x.repo.connection(c.d.userId, c.d.connectionId);
    return row === null ? null : parseKey(await this.x.vault.open(row.sealedKey, sealedFor(c.d.userId, row.id)));
  }

  private async rejected(c: Ctx, state: ExecState, order: OrderRow, reason: string): Promise<void> {
    const rejections = state.rejections + 1;
    const settle: OrderEnd = { id: order.id, status: "rejected", price: null, pnl: null, note: reason };
    c.log.push(logged("order", "refused", `Garuda refused to ${order.kind} the trade: ${reason}`, { symbol: state.memory.asked?.symbol ?? heldSymbol(c.playbook, state.memory), bar: order.bar }));
    const events = [this.event("rejected", `Garuda refused to ${order.kind} the trade: ${reason}`)];
    const next = { ...state, rejections };
    if (order.kind === "open" && rejections >= MAX_REJECTIONS) {
      const why = `Garuda refused ${String(rejections)} orders in a row. The last reason: ${reason}`;
      await this.write(c, next, { settle, events: [...events, this.event("halted", why)], end: { status: "stopped", reason: why }, release: 0 }, { severity: "urgent", title: `${c.playbook.name}: stopped`, body: why });
      return;
    }
    // Slower each time: Garuda pauses an account that keeps sending orders it refuses.
    const wait = Math.min(300_000, IN_TRADE_MS * 2 ** Math.min(rejections - 1, 5));
    await this.write(c, next, { settle, events, release: this.x.clock.now() + wait }, order.kind === "close" && rejections === 1 ? { severity: "urgent", title: `${c.playbook.name}: could not close the trade`, body: `Garuda refused: ${reason}. Cognis will try again. You can also close it at Garuda.` } : null);
  }

  /** Reads an order's outcome from the account: the position is there, or it is not. */
  private settled(c: Ctx, state: ExecState, order: OrderRow, account: AccountView, mark: bigint): { state: ExecState; end: OrderEnd; events: EventRow[]; tell: Tell | null } {
    const symbol = (order.kind === "open" ? state.memory.asked?.symbol : heldSymbol(c.playbook, state.memory)) ?? c.playbook.symbol;
    const own = account.positions.find((p) => p.symbol === symbol) ?? null;
    const ours = own !== null && own.side === order.side && own.size <= BigInt(order.size);
    const lost = (note: string) => ({ state, end: { id: order.id, status: "lost" as const, price: null, pnl: null, note }, events: [], tell: null });
    if (order.kind === "open" && !ours) return lost("No position appeared, so the order did not fill or closed at once.");
    if (order.kind === "close" && own !== null) return lost("The position is still open.");
    const f = this.filled(c, state, order.kind, order.reason, order.bar, BigInt(order.balanceBefore), { price: order.kind === "open" && own !== null ? own.entry : mark, account });
    return { state: f.state, end: { id: order.id, status: "filled", price: f.price, pnl: f.pnl, note: null }, events: [f.event], tell: f.tell };
  }

  private async reconcile(c: Ctx, state: ExecState, order: OrderRow, account: AccountView): Promise<ExecState> {
    const s = this.settled(c, state, order, account, state.seen?.price ?? 0n);
    if (!(await this.write(c, s.state, { settle: s.end, events: s.events }, s.tell))) throw new Error("the lease was lost");
    return s.state;
  }
}
