# Persistent agent guide: Cognis under OpenClaw, Hermes or any MCP runtime

Status: **setup guide.** It describes how to point an always-on agent runtime at Cognis
using the tools that exist today. Agent runtimes change their config formats often; where
this guide says "check your runtime's MCP config", use that runtime's current docs. Nothing
here asks you to paste a key into a prompt.

## What a persistent agent can do

Cognis exposes the same operations over Streamable HTTP MCP (`/mcp`) and over HTTP
(`POST /api/v1/tools/<name>`): 98 tools, authenticated by a Cognis API key in the
`Authorization: Bearer <key>` header. They cover:

- **Discovery:** `get_guide`, `list_venues`, `list_venue_markets`, `list_programs`,
  `get_pool_edge`, `browse_assets`, `get_candles`, `get_order_book`, `list_pools`,
  `list_tapes`, `get_leaderboard`.
- **Profile and portfolio:** `get_profile`, `update_profile`, `get_portfolio`. The profile is
  a name, handle, bio and preferences (no keys or secrets, and it changes no guardrails). It is
  private until its owner makes it public on the website; no tool can publish it or set a picture. The portfolio
  totals the user's own stored deployments in USDC and token hunts in SOL, split by mode,
  with status, watchlist and connection counts; it calls no venue and converts nothing.
- **Strategy work:** `get_playbook_schema`, `validate_playbook`, `create_playbook`,
  `list_playbooks`, `get_playbook`, `backtest_playbook`, `list_backtests`, `get_backtest`, `sweep_playbook`, `optimize_playbook`, `check_backtest`,
  `match_programs`, `get_readiness`, `start_deployment`, `tighten_guardrails`,
  `stop_deployment`, `restart_deployment`.
- **A whole strategy:** `get_strategy_phases` says where a strategy stands and which tools move it on;
  `set_variables` changes its variables and their ranges and saves the next version. No tool starts a live run.
- **Pump.fun token hunts:** `preview_token_hunt`, `start_token_hunt`, `list_token_hunts`,
  `get_token_hunt`, `stop_token_hunt`.
- **A setup marked on a chart:** `read_setup`. Send the marked bars, or the ones you read from a picture with their prices.
  Ask the person which level they meant, then show them the rule in words and every time it won and lost before saving it.
  `get_candles` with `levels: true` gives the day's levels to read a chart by.
- **Size and exposure:** `get_deployment` carries `sizing` (what a trade risks now, what the record supports, full Kelly
  for comparison only). `lower_trade_size` lowers it. `get_exposure` shows long, short, net and the BTC-equivalent
  position, and offers one paper hedge with its cost. Raising a size and opening or closing a hedge are the user's own acts.
- **Copying a wallet, on paper only:** `start_copy`, `list_copies`, `get_copy`, `stop_copy`. The user names the wallet.
- **Following live:** `watch_strategies`, or `GET /api/v1/stream` (server-sent events, same key).
- **Experiments and evidence:** `get_strategy_schema`, `create_strategy`,
  `diff_strategies`, `get_scenario_schema`, `run_scenario`, `compare_playbooks`,
  `get_strategy_log`, `log_step`, `create_study`, `run_study_test`, `publish_findings`.
- **Market pattern alerts:** `check_pattern` (how sure a pattern is), `create_alert`, `list_alerts`,
  `delete_alert`.
- **Alerts:** `create_watch`, `list_watches`, `delete_watch`, `list_notifications`,
  `notify_user`.

Paper trading, backtests, stress runs and pool signals need no venue account. Real orders
exist only for Garuda (server needs `VENUE_KEY_SECRET`, user connects an account) and
Pump.fun live (server needs `PUMP_LIVE=1`, the user's own wallet signs). Do not tell a user
otherwise: `list_venues` gives each venue's `status`, `integration`, `capabilities` and
`paper_only`.

## 1. Get a key

Issue a Cognis API key (web sign-in or `POST /api/v1/auth/dev` when `DEV_SIGNUP=1` on a
local server). Give the agent runtime the key through its **secret store or environment**,
not through the conversation. A key is shown once; store it once.

## 2. Register the MCP server

Cognis is a stateless Streamable HTTP MCP server. Most runtimes accept a JSON MCP server
entry with a URL and headers. The shape below is the common one; rename fields only if
OpenClaw or Hermes' current docs name them differently.

```json
{
  "mcpServers": {
    "cognis": {
      "type": "http",
      "url": "https://cognis.thrila.dev/mcp",
      "headers": {
        "Authorization": "Bearer ${COGNIS_API_KEY}"
      }
    }
  }
}
```

- Keep the key in the runtime's environment or secret manager as `COGNIS_API_KEY`, never
  inline in a file committed to source control or in the agent's system prompt.
- For local work use `http://localhost:8787/mcp` while `wrangler dev` is running.
- Tools have per-key limits enforced by the Worker (daily run quota, concurrent runs,
  notification throttles). A scheduled loop should treat `rate_limited` and `quota` replies
  as "wait for the next tick", not as an error to retry in a hot loop.

- To see charts in Claude's own chat, add Cognis there as a connector: Settings, Connectors, Add custom connector,
  the address above, sign-in by API key, header `Authorization`, value `Bearer` and the key. Terminals are not known
  to draw them; every result carries `page`, the address of the app screen that shows the same thing.
- In Claude Code, `/plugin marketplace add thrila/Cognis` then `/plugin install cognis@cognis` adds the skill: how to
  use Cognis, and the whole strategy language.

## 3. System prompt that keeps an always-on agent honest

Give the agent rules in its own instructions, not just in a scheduled message:

1. Call `get_guide` once per session before acting.
2. Treat every market claim as a hypothesis until a backtest, stress scenario or paper run
   exists. Quote the run id and the numbers `get_report` / `explain_run` return; never
   invent a statistic.
3. Never place a real trade or start a live deployment/hunt on your own initiative. Only
   the user can ask for `start_deployment` (live) or `start_token_hunt` (live), and the
   agent must restate the venue, size, daily floor and drawdown floor first.
4. Prefer paper. Report a blocked or failed tool call with the returned error and fix.
5. Do not claim a venue is live if `list_venues` says `paper_only: true`.
6. Pool signals (`get_pool_edge`) are display-only: they compare last stated prices and
   fees and do not model slippage or place trades.

## 4. Monitoring loops and cadence

Persistent agents are useful for **checking**, not for overtrading. A loop that runs more
often than the data changes just burns quota. Suggested cadence (adjust per key quota):

| Loop | Cadence | Calls | What to do with the answer |
|---|---|---|---|
| Venue and market health | every 15–30 min | `list_venues`, `get_candles` on held symbols | Report status changes, stale reads, or a venue that turned `paper_only`. |
| Deployment check | every 15 min while a paper/live deployment is open | `list_deployments`, `get_deployment` | Report equity, drawdown distance to floor, and any stop. Never widen a guardrail; `tighten_guardrails` only narrows. |
| Token hunt check | every 5–15 min while hunts run | `list_token_hunts`, `get_token_hunt` | Report fills, PnL and whether the trial passed. Live hunts require the user's wallet signature on each trade. |
| Pool signal watch | every 5–15 min per pair, not faster | `get_pool_edge({ base, quote })` | Report cross-pool net edge and fair price. Do not treat it as executable profit; slippage is not counted. |
| Research sweep | daily or on demand | `validate_playbook`, `backtest_playbook`, `run_scenario`, `compare_playbooks` | Propose candidates for paper trials; log every step with `log_step`. |
| Journal | after each loop decision | `log_step` | Keep an auditable record of what was checked, what changed, and what was skipped. |

Rules that keep a loop safe:

- **Idempotent ticks.** Each tick reads state fresh; it does not assume the previous tick
  finished. If a call fails, report and exit the tick.
- **No compounding actions.** An agent may propose `start_deployment` (paper) or a paper
  hunt; it may not restart a stopped run repeatedly or raise size.
- **Notify once.** Use `notify_user` or `create_watch` for things a person must see
  (a deployment stopping, a breached floor, a new signal on a watched pair), not for every
  poll.
- **Backoff on quota.** On `quota` or `rate_limited`, double the interval up to 4× until a
  tick succeeds.

Example loop (pseudo-code for any scheduler OpenClaw/Hermes provides):

```text
every 15m:
  guide = get_guide()                       # first run of the session only
  venues = list_venues()
  for d in list_deployments(open):
    dep = get_deployment(d.id)
    # report the status, equity and floors exactly as returned; never widen them
    if dep.status != "active":
      notify_user("deployment " + d.id + ": " + dep.status)
  for pair in watchers:
    edge = get_pool_edge(pair.base, pair.quote)
    if edge.ok and any(e.profitable for e in edge.edges):
      log_step(pair, "edge observed", top = edge.edges[0])
```

## 5. Approval gates

Put these gates in the agent's instructions and, where the runtime supports it, in tool
permissions:

| Action | Gate |
|---|---|
| Any read-only tool | No approval. |
| `create_*`, `validate_*`, `backtest_*`, `run_scenario`, `create_study`, `log_step` | No approval; these are simulations and records. |
| `start_deployment` on **paper** | Allowed for a validated playbook whose `get_readiness` passes. |
| `start_token_hunt` on **paper** | Allowed with the user's filters; state the limits in the report. |
| `start_deployment` on **live** | Explicit user approval per deployment. Restate venue, account, risk per trade, daily floor and drawdown floor. |
| `start_copy` (always **paper**) | Allowed for a wallet the user named. Never pick or rank wallets for them. |
| `start_token_hunt` on **live** | Explicit user approval; the user's wallet signs every trade. |
| `tighten_guardrails`, `lower_trade_size`, `stop_*` | Allowed at any time (they only reduce risk or stop). |
| Sending a notification or message to a person | Allowed for the events listed above; never send marketing. |

## 6. OpenClaw and Hermes notes

- **OpenClaw** (open-source personal agent gateway): register Cognis under its MCP server
  configuration using the HTTP entry above and keep the key in its secret store. If your
  build only supports stdio MCP servers, check its current docs for the HTTP/SSE option or
  put an MCP proxy that adds the `Authorization` header in front of Cognis. Use its
  scheduler/cron for the monitoring loops and its notification channel for `notify_user`
  events.
- **Hermes** (persistent agent runtime): the same MCP entry applies. Keep one long-lived
  agent per Cognis key rather than sharing a key across agents so quota and logs stay
  attributable. Check the runtime's current docs for the exact config key names and whether
  it passes environment variables through to MCP headers.
- In both: give the agent the system prompt from section 3 verbatim, set its memory to keep
  run ids and decisions (not API keys), and point its alert channel at the person who owns
  the key.

## What is not built yet

- No Cognis-hosted scheduler: the persistent loop lives in the agent runtime (OpenClaw,
  Hermes, a cron box). The Worker's cron handles its own watches and automated venue stops.
- No fine-grained OAuth scopes per tool yet: a key is one capability set plus quota.
- No agent-to-agent handoff or shared portfolio state.
