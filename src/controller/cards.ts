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
  const running = tool === "get_deployment" ? Running.safeParse(value) : null;
  if (running?.success === true) {
    const { symbol, timeframe, created_at, ended_at, last } = running.data;
    const r = await ctx.services.execution.chart({ symbol, timeframe, bars: Math.min(1_000, LEAD + Math.ceil(((ended_at ?? last?.at ?? created_at) - created_at) / BAR_MS[timeframe])), ...(ended_at === null ? {} : { to: ended_at }) });
    return r.ok ? r.value : null;
  }
  return null;
}

export async function cardMeta(ctx: OpContext, tool: string, value: unknown): Promise<Record<string, unknown>> {
  if (!hasCard(tool)) return {};
  // A card without its price chart is still a card; the text result never depends on it.
  const prices = await pricesFor(ctx, tool, value).catch(() => null);
  return { _meta: { [CARD_META]: { kind: CARDS[tool], home: ctx.services.home, data: jsonSafe(value), prices: jsonSafe(prices) } } };
}
