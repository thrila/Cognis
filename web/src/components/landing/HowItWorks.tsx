import { ArrowRight, CheckCircle2, Code2, GitCompare, Play } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { CopyButton } from '@/components/ui/CopyButton';
import { buttonClass } from '@/components/ui/Button';
import { KEY_PLACEHOLDER, mcpUrl, urlConfig } from '@/domain/mcp';

type StepId = 'write' | 'stress' | 'promote';
type ClientTab = 'claude' | 'cursor' | 'curl';

interface LoopStep {
  readonly id: StepId;
  readonly number: string;
  readonly title: string;
  readonly body: string;
  readonly artifactTitle: string;
  readonly artifactBadge: string;
  readonly code: string;
}

const STEPS: readonly LoopStep[] = [
  {
    id: 'write',
    number: '01',
    title: 'Your agent writes a strategy as data',
    body: 'Entry, exit, position sizing, and risk caps are submitted as validated JSON via create_strategy. Strategies never run arbitrary code and every revision gets an immutable version.',
    artifactTitle: 'create_strategy → strat_mom@2',
    artifactBadge: 'JSON schema · immutable',
    code: `{
  "name": "Momentum with liquidity guard",
  "universe": { "max_pools": 3, "min_liquidity_usd": 200000 },
  "entry": { "all": [{ "metric": "volume_1h_usd", "op": ">", "value": 50000 }] },
  "size": { "type": "pct_equity", "value": 25, "max_slippage_pct": 1.8 },
  "exit": { "any": [{ "type": "stop_loss_pct", "value": 12 }, { "type": "max_hold_ticks", "value": 180 }] },
  "risk": { "max_drawdown_pct": 25, "halt_on_stale_ticks": 3 }
}`,
  },
  {
    id: 'stress',
    number: '02',
    title: 'It replays calm and under all five shocks',
    body: 'Your agent runs start_batch across recorded CoinGecko tapes under calm, rug_storm, drain, wick, fake volume, and hidden holdouts. The tape never changes and no look-ahead is possible.',
    artifactTitle: 'start_batch → tape_5rfg9hry88 (3 pools · 8,928 ticks)',
    artifactBadge: 'Deterministic replay',
    code: `scenario          return     max_dd   worst_slip   stress_score
────────────────────────────────────────────────────────────────
calm              +8.40%     -2.10%       34 bps        91 / 100
rug_storm (v1)   -61.80%    -63.40%    4,820 bps        22 / 100
rug_storm (v2)    +3.10%     -4.60%      145 bps        86 / 100
holdout_seed_7    +6.20%     -3.90%       92 bps        89 / 100`,
  },
  {
    id: 'promote',
    number: '03',
    title: 'It diffs versions, verifies the hash & promotes',
    body: 'diff_strategies shows the exact parameter delta between v1 and v2. Every report carries a deterministic SHA-256 hash so you or any reviewer can replay it and verify the exact same output.',
    artifactTitle: 'diff_strategies(strat_mom@1, strat_mom@2)',
    artifactBadge: 'sha256:9f4a81d2…c81e',
    code: `  universe.min_liquidity_usd:  0        →  200000
  size.max_slippage_pct:       50.0     →  1.8
  risk.halt_on_stale_ticks:    null     →  3

  verdict: PROMOTED (stress_score +64 pts, max_dd -58.8% improved)
  proof:   sha256:9f4a81d2c7e04b93a8f10d24e7b51c81e`,
  },
];

const ORIGIN = window.location.origin;
const MCP_ENDPOINT = mcpUrl(ORIGIN);
const CLAUDE_SNIPPET = urlConfig(MCP_ENDPOINT, KEY_PLACEHOLDER);
const CURSOR_SNIPPET = JSON.stringify(
  {
    mcpServers: {
      cognis: {
        url: MCP_ENDPOINT,
        headers: { Authorization: `Bearer ${KEY_PLACEHOLDER}` },
      },
    },
  },
  null,
  2,
);
const CURL_SNIPPET = `curl -sS ${ORIGIN}/api/v1/tools/start_run \\
  -H "Authorization: Bearer ${KEY_PLACEHOLDER}" \\
  -H "Content-Type: application/json" \\
  -d '{"strategy":"strat_mom@2","tape":"tape_5rfg9hry88","scenario":"rug_storm","seed":"7"}'`;

const CLIENT_SNIPPETS: Readonly<Record<ClientTab, { label: string; code: string; hint: string }>> = {
  claude: {
    label: 'Claude Desktop',
    code: CLAUDE_SNIPPET,
    hint: 'Paste into your Claude Desktop / Claude Code MCP config.',
  },
  cursor: {
    label: 'Cursor / Windsurf',
    code: CURSOR_SNIPPET,
    hint: 'Paste into .cursor/mcp.json to give your IDE agent all 33 tools.',
  },
  curl: {
    label: 'HTTP / curl',
    code: CURL_SNIPPET,
    hint: 'Every MCP tool is also a typed JSON endpoint under /api/v1/tools/<name>.',
  },
};

export function HowItWorks() {
  const [activeStep, setActiveStep] = useState<StepId>('write');
  const [clientTab, setClientTab] = useState<ClientTab>('claude');

  const step = STEPS.find((s) => s.id === activeStep) ?? STEPS[0];
  const client = CLIENT_SNIPPETS[clientTab];

  return (
    <section id="how" className="border-b border-border py-16 sm:py-22" aria-labelledby="how-title">
      <div className="container-page">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div className="max-w-2xl">
            <p className="eyebrow">The agent loop</p>
            <h2 id="how-title" className="mt-2 text-title font-semibold tracking-tight text-balance">
              Try strategies until one holds up. Then trade that one.
            </h2>
            <p className="mt-3 text-sm leading-6 text-muted">
              Cognis never moves funds and never signs a swap. Inspect each stage of the autonomous loop below.
            </p>
          </div>
          <Link to="/docs" className={buttonClass('secondary', 'md', 'shrink-0')}>
            Read the full guide
            <ArrowRight aria-hidden="true" className="h-4 w-4" />
          </Link>
        </div>

        <div className="mt-8 grid gap-6 lg:grid-cols-[0.95fr_1.15fr] lg:items-start">
          <div role="tablist" aria-label="Agent workflow stages" className="space-y-3">
            {STEPS.map((item) => {
              const selected = item.id === activeStep;
              const Icon = item.id === 'write' ? Code2 : item.id === 'stress' ? Play : GitCompare;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => setActiveStep(item.id)}
                  className={`flex w-full gap-4 rounded-card border p-5 text-left transition-colors duration-150 ${
                    selected
                      ? 'border-accent/60 bg-surface'
                      : 'border-border bg-surface/50 hover:border-muted hover:bg-surface'
                  }`}
                >
                  <span
                    className={`grid h-9 w-9 shrink-0 place-items-center rounded-full border font-mono text-xs font-semibold nums ${
                      selected
                        ? 'border-accent bg-accent text-accent-ink'
                        : 'border-border bg-bg text-accent-text'
                    }`}
                  >
                    {item.number}
                  </span>
                  <div>
                    <div className="flex items-center gap-2 text-sm font-semibold text-text">
                      <Icon aria-hidden="true" className="h-3.5 w-3.5 text-accent-text" />
                      {item.title}
                    </div>
                    <p className="mt-1.5 text-xs leading-5 text-muted">{item.body}</p>
                  </div>
                </button>
              );
            })}
          </div>

          {step === undefined ? null : (
            <div role="tabpanel" className="overflow-hidden rounded-card border border-border bg-surface">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-surface-2 px-5 py-3">
                <span className="inline-flex items-center gap-2 font-mono text-xs font-medium text-text">
                  <CheckCircle2 aria-hidden="true" className="h-3.5 w-3.5 text-accent-text" />
                  {step.artifactTitle}
                </span>
                <span className="font-mono text-[11px] text-accent-text">{step.artifactBadge}</span>
              </div>
              <pre className="overflow-x-auto bg-bg p-5 font-mono text-xs leading-6 text-text">
                <code>{step.code}</code>
              </pre>
            </div>
          )}
        </div>

        <div id="mcp-setup" className="mt-10 overflow-hidden rounded-card border border-border bg-surface">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-3.5">
            <div className="flex flex-wrap items-center gap-3">
              <div>
                <h3 className="text-sm font-semibold">Connect over MCP or HTTP</h3>
                <p className="text-xs text-muted">{client.hint}</p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div role="tablist" aria-label="MCP client format" className="inline-flex rounded-lg border border-border bg-bg p-0.5">
                {(['claude', 'cursor', 'curl'] as const).map((tab) => (
                  <button
                    key={tab}
                    type="button"
                    role="tab"
                    aria-selected={clientTab === tab}
                    onClick={() => setClientTab(tab)}
                    className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors duration-150 ${
                      clientTab === tab ? 'bg-accent text-accent-ink' : 'text-muted hover:text-text'
                    }`}
                  >
                    {CLIENT_SNIPPETS[tab].label}
                  </button>
                ))}
              </div>
              <CopyButton value={client.code} label="Copy snippet" />
            </div>
          </div>
          <pre className="overflow-x-auto bg-bg p-5 font-mono text-xs leading-6 text-muted">
            <code>{client.code}</code>
          </pre>
        </div>
      </div>
    </section>
  );
}
