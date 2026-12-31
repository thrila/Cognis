import { z } from "zod";
import { BAR_MS, TIMEFRAMES } from "../model/venue.js";
import { jsonSafe } from "../service/views.js";
import type { OpContext } from "./operations.js";

// Cards in agent chat (SPEC.md "Cards in agent chat"), by the MCP Apps standard: a tool names a
// ui:// page, and the chat draws the tool's result with it. The card's data rides in the
// result's _meta, which the page gets and the model does not, so charts cost no tokens.

export const CARD_URI = "ui://cognis/card";
export const CARD_MIME = "text/html;profile=mcp-app";
export const CARD_META = "cognis/card";

const CARDS: Readonly<Record<string, string>> = {
  list_programs: "programs",
  backtest_playbook: "backtest",
  match_programs: "match",
  run_validation: "validation",
  get_readiness: "readiness",
  get_deployment: "deployment",
  list_deployments: "deployments",
  get_candles: "candles",
  get_leaderboard: "leaderboard",
  test_product: "product",
  sweep_playbook: "sweep",
  preview_token_hunt: "hunt_preview",
  list_token_hunts: "hunts",
  get_token_hunt: "hunt",
  get_strategy_phases: "phases",
  set_variables: "variables",
  inspect_playbook: "inspect",
  read_setup: "setup",
  optimize_playbook: "optimise",
  check_backtest: "check",
  run_scenario: "scenario",
  compare_playbooks: "compare",
  start_deployment: "started",
  restart_deployment: "started",
  stop_deployment: "stopped",
  check_pattern: "pattern",
  create_alert: "alert",
  list_alerts: "alerts",
  get_portfolio: "portfolio",
};
export const hasCard = (tool: string): boolean => Object.hasOwn(CARDS, tool);

const Frame = z.enum(TIMEFRAMES);
const Tested = z.object({ symbol: z.string(), timeframe: Frame, result: z.object({ from: z.number(), to: z.number() }) });
const Running = z.object({ symbol: z.string(), timeframe: Frame, created_at: z.number(), ended_at: z.number().nullable(), last: z.object({ at: z.number() }).nullable() });
const Looked = z.object({ symbol: z.string(), timeframe: Frame });
const Levelled = z.object({ symbol: z.string(), timeframe: Frame, candles: z.array(z.tuple([z.number()], z.number())), levels: z.object({}) });
const Marked = z.object({ symbol: z.string(), timeframe: Frame, marks: z.array(z.object({ time: z.number() })).min(1) });
/** As many bars as check_pattern lists hits for. */
const LOOKED_BARS = 300;
/** Bars of context before a deployment began. */
const LEAD = 60;

/** The prices behind a result, where it has any to show. */
async function pricesFor(ctx: OpContext, tool: string, value: unknown): Promise<unknown> {
  const tested = tool === "backtest_playbook" ? Tested.safeParse(value) : null;
  if (tested?.success === true) {
    const { symbol, timeframe, result } = tested.data;
    const r = await ctx.services.execution.chart({ symbol, timeframe, bars: Math.min(1_000, Math.max(10, Math.ceil((result.to - result.from) / BAR_MS[timeframe]))), to: result.to });
    return r.ok ? r.value : null;
  }
  const looked = tool === "check_pattern" ? Looked.safeParse(value) : null;
  if (looked?.success === true) {
    const r = await ctx.services.execution.chart({ ...looked.data, bars: LOOKED_BARS });
    return r.ok ? r.value : null;
  }
  const drawn = tool === "get_candles" ? Levelled.safeParse(value) : null;
  if (drawn?.success === true) {
    const { symbol, timeframe, candles } = drawn.data;
    const r = await ctx.services.execution.chart({ symbol, timeframe, bars: Math.max(10, candles.length), to: (candles.at(-1)?.[0] ?? 0) + 1, levels: true }, true);
    return r.ok ? r.value : null;
  }
  const marked = tool === "read_setup" ? Marked.safeParse(value) : null;
  if (marked?.success === true) {
    const { symbol, timeframe, marks } = marked.data;
    const times = marks.map((m) => m.time);
    const [first, last] = [Math.min(...times), Math.max(...times)];
    const r = await ctx.services.execution.chart({ symbol, timeframe, bars: Math.min(600, Math.max(200, Math.ceil((last - first) / BAR_MS[timeframe]) + 120)), to: last + 40 * BAR_MS[timeframe], levels: true }, true);
    return r.ok ? r.value : null;
  }
  const running = tool === "get_deployment" ? Running.safeParse(value) : null;
  if (running?.success === true) {
    const { symbol, timeframe, created_at, ended_at, last } = running.data;
    const r = await ctx.services.execution.chart({ symbol, timeframe, bars: Math.min(1_000, LEAD + Math.ceil(((ended_at ?? last?.at ?? created_at) - created_at) / BAR_MS[timeframe])), ...(ended_at === null ? {} : { to: ended_at }) });
    return r.ok ? r.value : null;
  }
  return null;
}

/** Claude puts a result of over about 150,000 characters in a file, and then draws no card at all. */
export const MOST_CHARS = 130_000;
/** The columns of a price row after its time. */
const PriceRows = z.looseObject({ candles: z.array(z.tuple([z.number(), z.number(), z.number(), z.number(), z.number()])) });

/** The same stretch in half as many bars: two become one, with the highest high and the lowest low of both. */
export function halved<T extends z.output<typeof PriceRows>>(prices: T): T {
  const candles = prices.candles.flatMap((a, i): (typeof prices.candles)[number][] => {
    if (i % 2 === 1) return [];
    const b = prices.candles[i + 1] ?? a;
    return [[a[0], a[1], Math.max(a[2], b[2]), Math.min(a[3], b[3]), b[4]]];
  });
  return { ...prices, candles };
}
/** Prices that leave the whole answer small enough to draw. The card is told what it was given, so it can say so. */
export function fitted(prices: unknown, room: number): unknown {
  const read = PriceRows.safeParse(prices);
  if (!read.success) return prices;
  let kept = read.data;
  while (JSON.stringify(kept).length > room) {
    if (kept.candles.length < 20) return null;
    kept = halved(kept);
  }
  // The day's levels are one value a bar: once bars are joined they would stand at the wrong ones (MN-DL-3).
  return kept.candles.length === read.data.candles.length ? kept : { ...kept, levels: undefined };
}

const Ref = z.string().regex(/^[A-Za-z0-9_-]{1,80}(@\d{1,9})?$/);
const Shown = z.object({ playbook: Ref.optional().catch(undefined), deployment: Ref.optional().catch(undefined), id: Ref.optional().catch(undefined), symbol: Ref.optional().catch(undefined) });
const RUNS: ReadonlySet<string> = new Set(["get_deployment", "start_deployment", "restart_deployment", "stop_deployment"]);
const LOOKS: ReadonlySet<string> = new Set(["get_candles", "check_pattern", "read_setup"]);
const PAGES: Readonly<Record<string, string>> = { get_portfolio: "/app/portfolio", get_leaderboard: "/app/leaderboard", list_deployments: "/app/desk", list_alerts: "/app/alerts", test_product: "/app/baskets" };

/** The page of the app that shows a result, for people whose chat draws no card. Null when it has none. */
export function pageFor(home: string, tool: string, value: unknown): string | null {
  if (!hasCard(tool)) return null;
  const at = Shown.safeParse(value);
  const seen = at.success ? at.data : {};
  const bare = (ref: string): string => ref.split("@")[0] ?? ref;
  const run = seen.deployment ?? seen.id;
  if (RUNS.has(tool)) return run === undefined ? null : `${home}/app/desk/${run}`;
  if (LOOKS.has(tool)) return seen.symbol === undefined ? null : `${home}/app/markets/${bare(seen.symbol)}`;
  const page = PAGES[tool];
  if (page !== undefined) return `${home}${page}`;
  return seen.playbook === undefined ? null : `${home}/app/playbooks/${bare(seen.playbook)}`;
}

export async function cardMeta(ctx: OpContext, tool: string, value: unknown): Promise<Record<string, unknown>> {
  if (!hasCard(tool)) return {};
  // A card without its price chart is still a card; the text result never depends on it.
  const prices = await pricesFor(ctx, tool, value).catch(() => null);
  const data = jsonSafe(value);
  // The data goes out twice: as text for the model, and here for the card.
  const room = MOST_CHARS - 2 * JSON.stringify(data).length;
  return { _meta: { [CARD_META]: { kind: CARDS[tool], home: ctx.services.home, data, prices: fitted(jsonSafe(prices), room) } } };
}
