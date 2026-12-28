import { HuntInput, type Hunt } from "./hunt.js";
import { readTokenScript, SETTINGS, type TokenScript } from "./script/token.js";
import type { PlaybookIssue } from "./playbook.js";

// A strategy file for new tokens as the hunt it runs as (SPEC.md "Pump.fun"). The file picks tokens
// and sets each trade's exits; the money limits are the hunt's own, checked by the same rules.

export type TokenFileResult = { readonly ok: true; readonly hunt: Hunt & { readonly script: TokenScript } } | { readonly ok: false; readonly issues: PlaybookIssue[] };

const KEY: Readonly<Record<(typeof SETTINGS)[number], string>> = { bankroll: "bankroll_sol", per_trade: "per_trade_sol", max_open: "max_open", max_trades_per_day: "max_trades_per_day", max_losses_in_row: "max_losses_in_row", daily_loss: "daily_loss_sol", total_loss: "total_loss_sol", max_round_trip: "max_round_trip_pct" };
/** Everything open: the file is the filter. */
const OPEN = { min_age_min: 0, max_age_min: 1_000_000, min_liquidity_usd: 0, min_mcap_usd: 0, max_mcap_usd: 1e10, min_holders: 0, min_traders_1h: 0, min_volume_1h_usd: 0, max_dev_pct: 100, max_top_holders_pct: 100, safe_rights: false };

export function parseTokenFile(source: string, params: Readonly<Record<string, unknown>> = {}): TokenFileResult {
  const r = readTokenScript(source, params);
  if (!r.ok) return { ok: false, issues: [{ path: "source", ...r.issue }] };
  const { script } = r;
  const guardrails = Object.fromEntries(SETTINGS.flatMap((s) => (script.settings[s] === undefined ? [] : [[KEY[s], script.settings[s]]])));
  const hunt = HuntInput.safeParse({ name: script.name, filters: { ...OPEN, ...(script.launchpads.length === 0 ? {} : { launchpads: script.launchpads }) }, entry: { min_change_5m_pct: -100, max_change_5m_pct: 100_000, min_buy_share_pct: 0 }, exit: {}, guardrails });
  if (hunt.success) return { ok: true, hunt: { ...hunt.data, script } };
  const issue = hunt.error.issues[0];
  const last = String(issue?.path[1] ?? "");
  const setting = SETTINGS.find((s) => KEY[s] === last) ?? (last === "launchpads" ? last : "name");
  return { ok: false, issues: [{ path: "source", ...script.lineOf(setting), message: `\`${setting}\`: ${issue?.message ?? "not allowed"}` }] };
}

const quote = (s: string): string => `"${s.replace(/["\\\n\r]/g, "'")}"`;
/** Bounds around a value, wide enough to move it both ways and always holding it. */
const around = (v: number, min: number, max: number, step: number): string => `param(${String(v)}, min=${String(Math.min(v, min))}, max=${String(Math.max(v, max))}, step=${String(step)}`;

/** An older setup of filters as a file that buys the same tokens and leaves them the same way. */
export function toTokenSource(h: Hunt): string {
  const { filters: f, entry: e, exit: x, guardrails: g } = h;
  const p = (name: string, value: string, label: string): string => `${name} = ${value}, label=${quote(label)})`;
  const checks = [
    ["age", `youngest <= age <= oldest`],
    ["liquid", "liquidity >= least_liquidity"],
    ["cap", `${String(f.min_mcap_usd)} <= market_cap <= ${String(f.max_mcap_usd)}`],
    ["holders", `holders >= least_holders`],
    ["traders", `traders_1h >= ${String(f.min_traders_1h)}`],
    ["volume", `volume_1h >= ${String(f.min_volume_1h_usd)}`],
    ...(f.stage === "any" ? [] : [["stage", f.stage === "graduated" ? "graduated" : "not graduated"]]),
    // At 100 a share is not asked about at all, even when the feed does not say it.
    ...(f.max_dev_pct >= 100 ? [] : [["maker holds little", `dev_share <= ${String(f.max_dev_pct)}`]]),
    ...(f.max_top_holders_pct >= 100 ? [] : [["spread out", `top_share <= ${String(f.max_top_holders_pct)}`]]),
    ...(f.safe_rights ? [["safe", "safe"]] : []),
    ["moving", `least_move <= change_5m <= ${String(e.max_change_5m_pct)}`],
    ["buyers", `buy_share >= ${String(e.min_buy_share_pct)}`],
  ];
  return `"""Buys new tokens that pass every check below, the most traded first."""

name = ${quote(h.name)}
venue = "pumpfun"
launchpads = [${f.launchpads.map(quote).join(", ")}]

# Which tokens. Ages are in minutes, amounts in dollars
${p("youngest", around(f.min_age_min, 0, 120, 1), "Youngest, minutes")}
${p("oldest", around(f.max_age_min, 10, 43_200, 10), "Oldest, minutes")}
${p("least_liquidity", around(f.min_liquidity_usd, 0, 250_000, 1_000), "Liquidity, at least")}
${p("least_holders", around(f.min_holders, 0, 2_500, 25), "Holders, at least")}
${p("least_move", around(e.min_change_5m_pct, -20, 50, 1), "Up in 5 minutes, at least %")}

# When to sell, in percent and minutes
${p("stop", around(x.stop_loss_pct, 3, 90, 1), "Stop, %")}
${p("target", around(x.take_profit_pct, 5, 500, 5), "Target, %")}${x.trailing_pct === null ? "" : `\n${p("trail", around(x.trailing_pct, 3, 90, 1), "Falls from its high, %")}`}
${p("hold", around(x.max_hold_min, 5, 1_440, 5), "Longest hold, minutes")}

# Money, in SOL
bankroll = ${String(g.bankroll_sol)}
per_trade = ${String(g.per_trade_sol)}
daily_loss = ${String(g.daily_loss_sol)}
total_loss = ${String(g.total_loss_sol)}
max_open = ${String(g.max_open)}
max_trades_per_day = ${String(g.max_trades_per_day)}
max_losses_in_row = ${String(g.max_losses_in_row)}
# What buying and selling straight back may cost, in percent
max_round_trip = ${String(g.max_round_trip_pct)}


def on_token():
    good = True
${checks.map(([name = "", test = ""]) => `    good = signal(${quote(name)}, ${test}) and good`).join("\n")}
    if good:
        buy(stop=stop, target=target${x.trailing_pct === null ? "" : ", trail=trail"}, hold=hold, score=volume_5m)
`;
}
