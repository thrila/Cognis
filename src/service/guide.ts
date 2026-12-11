import { EXAMPLE_STRATEGY } from "../core/strategy.js";
import { STRESS_FORMULA } from "../core/report.js";

// get_guide: what an agent needs to use Cognis well, in one read. Also served as an MCP
// resource. Plain text so any client can show it.

export const GUIDE = `# Cognis: stress-test Solana trading strategies before they touch money

Cognis replays recorded Solana pool data (one bar per pool per second) through shadow
constant-product pools and runs your strategy against it under adversarial scenarios.

## Workflow
1. list_tapes and list_pools: see what data exists. get_market shows one pool's latest bar.
2. get_strategy_schema, then validate_strategy until it returns ok. Errors give the JSON path,
   a stable code and a fix.
3. create_strategy saves version 1. Saving again with the same id makes version 2; old
   versions never change, so old runs stay reproducible.
4. start_run with {strategy: "strat_x@1", tape: "tape_x", scenario: "calm"}. With wait: true
   (the default) the summary report comes back in the same call.
5. Rerun under "rug_storm", "liquidity_crunch" and "bad_data_day". Read the checks and
   shock reactions; fix the strategy; save a new version; rerun; compare_runs.
6. Test the final version on a tape recorded later than the ones you tuned on, and with
   scenario "holdout": a hidden shock schedule you cannot tune against.

## Units
- Amounts are exact micro-USDC strings ("micro") plus readable text ("text").
- Percent fields in strategies accept at most 2 decimals (12.5 is fine, 12.345 is refused).
- Starting balance is 10,000 USDC. Ticks are 1 second.

## Scenarios
Presets: calm, rug_storm, liquidity_crunch, bad_data_day. Custom scenarios (create_scenario)
combine shocks: liquidity_drain, price_wick, rug_pull, fake_volume, stale_feed. A shock starts
at {start_tick} or {trigger: "first_position_opened", delay_ticks}.
"holdout" draws 2 to 3 hidden shocks from a seed the server picks; the report shows them
once the run ends. A holdout run refuses a seed.

## Stress score
${STRESS_FORMULA}

## Example strategy
${JSON.stringify(EXAMPLE_STRATEGY, null, 2)}

## Studies (research a client can rely on)
1. create_study: question, hypothesis, strategies, structured criteria (metric, op, threshold,
   min_tapes), tuning tapes and held-back test tapes recorded later. A saved version never
   changes; send its id to save the next version.
2. Tune: start_run with study: "study_x@1" on its tuning tapes only.
3. Test: run_study_test once per strategy version; it runs every test tape under every test
   scenario (default "holdout"). Calling it again returns the same runs.
4. publish_findings with your recommendation. Cognis computes the answer, pass/fail per
   criterion, out-of-sample ranges (median, worst, best), in-sample results labelled as such,
   what broke it, search effort and evidence. Cite only the study's run ids. The share link
   is read-only and shows the findings alone.

## Forward tests (live runs)
start_run with live true on a tape whose status is recording follows the market as it is
recorded, from the next tick: the run never sees a tick from before it started. Use scenario
"calm" or a saved scenario (shocks at start_tick or after the first position). get_run shows
the report so far, marked live, with no hash. stop_run, or the tape finishing, closes it on
its exact tick window (live.from_tick to live.to_tick), and from then on it replays to its
hash like any other run. At most 5 live runs open per user.

## Notifications and watches
notify_user tells your user something (20 an hour per key, 5 urgent; links only through
\`links\`). create_watch leaves a standing question checked on every live tick, with the
same universe and conditions as a strategy entry; when it holds your user is notified, then
it stays quiet for cooldown_ticks. At most 20 watches per workspace.

## Limits
5 runs active per API key, 500 runs per key per UTC day. Every response carries
\`quota: { runs_left_today, concurrent_free }\` (over MCP, as the last content item). Send an idempotency_key with
start_run so a retried call never starts a second run. After 20 runs of one strategy on the
same tape and scenario you will get a warning: results tuned that hard rarely hold.

Data by Coingecko API.
`;
