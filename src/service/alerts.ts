import { z } from "zod";
import { assure, AFTER_BARS, hits, lastClosed, needOf, Pattern, toTell, VERDICT_WORDS, wordsOf, type Assurance } from "../core/pattern.js";
import { closedCandles } from "../core/playbook.js";
import { beforeSeal } from "../core/proof.js";
import { tapeOf } from "../core/script/tape.js";
import type { Random } from "../core/random.js";
import { SEVERITIES } from "../core/notify.js";
import { appError, fail, ok, type Result } from "../model/errors.js";
import { price } from "../model/fixed.js";
import { newId } from "../model/ids.js";
import { BAR_MS, TIMEFRAMES, type Candle, type Timeframe } from "../model/venue.js";
import type { Clock } from "../platform/clock.js";
import type { AlertRepository, AlertRow, Series } from "../repository/alerts.js";
import type { MarketStore } from "./market-store.js";
import type { NotifyService } from "./notify.js";

// Market pattern alerts (SPEC.md "Market pattern alerts"): how sure a pattern is, alerts on it,
// and the minute's check of every alert that has a new closed bar.

export const MAX_ALERTS = 20;
/** Enough bars for the longest pattern, and the bars looked back at after a gap. */
const CHECK_BARS = 600;
/** Hits listed for a chart. */
const SHOWN_BARS = 300;
/** Alerts of one market judged in one check; the rest wait a minute. */
const PER_MARKET = 500;

export const LookInput = z.strictObject({
  symbol: z.string().regex(/^[A-Za-z0-9]{1,16}$/, "a market symbol, such as SOL").transform((s) => s.toUpperCase()),
  timeframe: z.enum(TIMEFRAMES).default("1h"),
  pattern: Pattern,
});
export const AlertInput = LookInput.extend({
  name: z.string().trim().min(1).max(60).optional(),
  severity: z.enum(SEVERITIES).default("notable"),
  cooldown_bars: z.number().int().min(0).max(500).default(6),
});

const Sure = z.object({ times: z.number(), worked: z.number(), usual: z.number(), share: z.number().nullable(), low: z.number().nullable(), high: z.number().nullable(), z: z.number().nullable(), verdict: z.enum(["too_few", "usual", "better", "worse"]), move: z.number().nullable() });
type Sure = z.output<typeof Sure>;

const pct = (v: number): string => `${String(Math.round(v * 100))}%`;
const did = (p: Pattern): string => (p.kind === "squeeze" || p.side === "either" ? "moved more than usual" : (p.kind === "stretched" ? p.side === "down" : p.side === "up") ? "was higher" : "was lower");
/** How sure it is, in one sentence that never promises anything (MN-AL-6). */
export function sureWords(p: Pattern, s: Sure): string {
  if (s.share === null) return "It has not come up in the stored bars, so there is nothing to judge it by.";
  return `It came up ${String(s.times)} ${s.times === 1 ? "time" : "times"}; ${String(AFTER_BARS)} bars later price ${did(p)} ${pct(s.share)} of the time, against ${pct(s.usual)} from any bar: ${VERDICT_WORDS[s.verdict]}.`;
}

export interface AlertDeps {
  alerts: AlertRepository;
  store: Pick<MarketStore, "history" | "latest" | "markets">;
  notify: Pick<NotifyService, "fromAlert">;
  clock: Clock;
  random: () => Random;
}

export class AlertService {
  constructor(private readonly d: AlertDeps) {}

  private async bars(symbol: string, timeframe: Timeframe): Promise<Result<Candle[]>> {
    try {
      if (!(await this.d.store.markets()).value.some((m) => m.symbol === symbol)) return fail(appError("not_found", `no market ${symbol} at Garuda`, { path: "symbol", fix: "list_venue_markets shows what it trades" }));
      const bars = closedCandles(await this.d.store.history(symbol, timeframe), timeframe, this.d.clock.now());
      return bars.length === 0 ? fail(appError("internal", `there are no prices for ${symbol} yet`, { fix: "try again in a minute" })) : ok(bars);
    } catch {
      return fail(appError("internal", "prices could not be read just now", { fix: "try again in a minute" }));
    }
  }

  private sure(p: Pattern, bars: readonly Candle[]): Sure {
    // MN-AL-4: judged on the bars before the seal, like every other test.
    const open = beforeSeal([{ candles: [...bars] }])[0]?.candles ?? [];
    const { at: _found, ...a }: Assurance & { at: readonly number[] } = assure(p, tapeOf(open));
    return a;
  }

  /** How sure a pattern is on one market, and where it came up lately. Makes nothing. */
  async look(i: z.output<typeof LookInput>): Promise<Result<unknown>> {
    const r = await this.bars(i.symbol, i.timeframe);
    if (!r.ok) return r;
    const tape = tapeOf(r.value);
    const last = r.value.length - 1;
    const recent: number[] = [];
    for (let k = Math.max(0, last - SHOWN_BARS + 1); k <= last; k += 1) if (hits(i.pattern, tape, k)) recent.push(r.value[k]?.time ?? 0);
    const s = this.sure(i.pattern, r.value);
    return ok({ symbol: i.symbol, timeframe: i.timeframe, pattern: i.pattern, words: `${i.symbol} ${wordsOf(i.pattern)}`, now: recent.at(-1) === r.value[last]?.time, recent, sure: s, sure_words: sureWords(i.pattern, s), after_bars: AFTER_BARS, note: "Judged on past bars before the sealed last fifth. It says what happened before, not what will. An alert never trades." });
  }

  async create(userId: string, i: z.output<typeof AlertInput>): Promise<Result<unknown>> {
    const r = await this.bars(i.symbol, i.timeframe);
    if (!r.ok) return r;
    const now = this.d.clock.now();
    const a = {
      id: newId("alert", this.d.random()),
      userId,
      name: i.name ?? `${i.symbol} ${wordsOf(i.pattern)}`.slice(0, 60),
      symbol: i.symbol,
      timeframe: i.timeframe,
      patternJson: JSON.stringify(i.pattern),
      severity: i.severity,
      cooldownBars: i.cooldown_bars,
      sureJson: JSON.stringify(this.sure(i.pattern, r.value)),
      // MN-AL-1: what has closed already is not news.
      checkedBar: lastClosed(now, i.timeframe),
      createdAt: now,
    };
    if (!(await this.d.alerts.create(a, MAX_ALERTS))) return fail(appError("limit_reached", `at most ${String(MAX_ALERTS)} alerts`, { fix: "delete_alert one you no longer need" }));
    return ok(this.view({ ...a, firedBar: null, firedAt: null, firedCount: 0 }));
  }

  /** Stored rules are parsed again on the way out; one that no longer reads is null. */
  private read(a: AlertRow): { p: Pattern; s: Sure } | null {
    const [p, s] = [Pattern.safeParse(JSON.parse(a.patternJson)), Sure.safeParse(JSON.parse(a.sureJson))];
    return p.success && s.success ? { p: p.data, s: s.data } : null;
  }

  private view(a: AlertRow) {
    const r = this.read(a);
    if (r === null) return null;
    return { id: a.id, name: a.name, symbol: a.symbol, timeframe: a.timeframe, pattern: r.p, words: `${a.symbol} ${wordsOf(r.p)}`, severity: a.severity, cooldown_bars: a.cooldownBars, sure: r.s, sure_words: sureWords(r.p, r.s), fired: a.firedCount, last_fired: a.firedBar === null || a.firedAt === null ? null : { bar: a.firedBar, at: a.firedAt }, created_at: a.createdAt };
  }

  list = async (userId: string): Promise<unknown[]> => (await this.d.alerts.list(userId)).flatMap((a) => this.view(a) ?? []);

  async remove(userId: string, id: string): Promise<Result<unknown>> {
    return (await this.d.alerts.remove(userId, id)) ? ok({ removed: id }) : fail(appError("not_found", `no alert ${id}`, { fix: "list_alerts shows yours" }));
  }

  /** The minute's check: up to `budget` markets, each asked for once. Returns how many alerts fired. */
  async check(budget: number): Promise<number> {
    const now = this.d.clock.now();
    const due: (Series & { triedAt: number })[] = [];
    for (const tf of TIMEFRAMES) {
      const closed = lastClosed(now, tf);
      // Tried since the bar closed and still nothing: the market may be shut. Ask again less often.
      const before = Math.max(closed + BAR_MS[tf], now - Math.max(55_000, BAR_MS[tf] / 12));
      due.push(...(await this.d.alerts.dueSeries(tf, closed, before, budget)));
    }
    let fired = 0;
    for (const s of due.sort((a, b) => a.triedAt - b.triedAt).slice(0, budget)) {
      try {
        // Marked first: a market that cannot be read goes to the back of the line (MN-AL-5).
        await this.d.alerts.tried(s, now);
        fired += await this.checkOne(s, now);
      } catch (e) {
        console.error(`alerts ${s.symbol} ${s.timeframe}`, e instanceof Error ? e.message.slice(0, 200) : "");
      }
    }
    return fired;
  }

  private async checkOne(s: Series, now: number): Promise<number> {
    const bar = BAR_MS[s.timeframe];
    const bars = closedCandles(await this.d.store.latest(s.symbol, s.timeframe, CHECK_BARS, null), s.timeframe, now);
    const newest = bars.at(-1);
    if (newest === undefined) return 0;
    const tape = tapeOf(bars);
    let fired = 0;
    for (const a of await this.d.alerts.dueIn(s, newest.time, PER_MARKET)) {
      const r = this.read(a);
      // Too little history to judge by is not "nothing happened": wait for more.
      if (r === null || bars.length <= needOf(r.p)) continue;
      const cooldownMs = a.cooldownBars * bar;
      const at = toTell(r.p, tape, a.checkedBar, a.firedBar === null ? 0 : a.firedBar + cooldownMs + bar, now, s.timeframe);
      const hit = at === null ? undefined : bars[at];
      try {
        if (hit === undefined) {
          await this.d.alerts.checked(a.id, newest.time);
          continue;
        }
        const closedAt = `${new Date(hit.time + bar).toISOString().slice(0, 16).replace("T", " ")} UTC`;
        const id = await this.d.notify.fromAlert({ ...a, cooldownMs }, hit.time, newest.time, {
          title: `${a.symbol} ${wordsOf(r.p)}`,
          body: `${s.timeframe} bar closed at ${price(hit.close)}, ${closedAt}. ${sureWords(r.p, r.s)} This is what happened before, not a forecast.`,
          links: { market: a.symbol },
        });
        if (id !== null) fired += 1;
      } catch (e) {
        // Not marked as judged, so the next check looks at this bar again.
        console.error(`alert ${a.id}`, e instanceof Error ? e.message.slice(0, 200) : "");
      }
    }
    return fired;
  }
}
