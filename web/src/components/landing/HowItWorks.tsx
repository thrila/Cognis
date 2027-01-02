import { ArrowRight, Bot, CheckCircle2, Code2, GitCompare, Play } from 'lucide-react';
import { useState } from 'react';
import { Link } from '@/components/link';
import { useOrigin } from '@/hooks/origin';
import { CopyButton } from '@/components/ui/CopyButton';
import { buttonClass } from '@/components/ui/Button';
import { KEY_PLACEHOLDER, mcpUrl, connectorText } from '@/domain/agents';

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
    title: 'It writes the strategy',
    body: 'One Python-style file, with the numbers you may want to change as variables. Cognis reads it and never runs it as code.',
    artifactTitle: 'trend_pullback.cg',
    artifactBadge: 'create_playbook',
    code: `universe = ["BTC", "ETH", "SOL"]
timeframe = "1h"

trend_len = param(120, min=40, max=200, step=10)
dip = param(38, min=20, max=50)

trend = ema(close, trend_len)
heat = rsi(close, 14)

def on_bar():
    if close > trend and heat < dip:
        stop = pct(2 * atr(14))
        go_long(stop=stop, target=stop * 2)`,
  },
  {
    id: 'stress',
    number: '02',
    title: 'It tests every version',
    body: 'Fees and slippage included, inside the account\u2019s own limits. The last fifth of history stays sealed until the strategy is judged.',
    artifactTitle: 'Trend pullback 4h, version 3, six coins, 400 days',
    artifactBadge: 'backtest',
    code: `markets     BTC, ETH, SOL, HYPE, ZEC, SUI
trades      43, of which 28 won
result      +501.25 USD on a 5,000 USD account
low point   0.07% under the starting balance
verdict     passed, then passed the sealed test

next        run it on live prices`,
  },
  {
    id: 'promote',
    number: '03',
    title: 'Only the proven ones run',
    body: 'It runs on live prices around the clock, with every decision in the log. The button that puts money on it is yours alone.',
    artifactTitle: 'Your agent works. You are in charge',
    artifactBadge: 'start_deployment',
    code: `agent    writes, tests, validates and runs strategies
agent    tightens limits while they run
you      set the limits
you      press go
you      hold the keys`,
  },
];

const cursorSnippet = (origin: string): string => JSON.stringify(
  {
    mcpServers: {
      cognis: {
        url: mcpUrl(origin),
        headers: { Authorization: `Bearer ${KEY_PLACEHOLDER}` },
      },
    },
  },
  null,
  2,
);
const curlSnippet = (origin: string): string => `curl -sS ${origin}/api/v1/tools/browse_assets \\
  -H "Authorization: Bearer ${KEY_PLACEHOLDER}" \\
  -H "Content-Type: application/json" \\
  -d '{"kind":"perp","query":"nvidia"}'`;

const CLIENTS: Readonly<Record<ClientTab, { label: string; code: (origin: string) => string; hint: string }>> = {
  claude: {
    label: 'Claude',
    code: (origin) => connectorText(mcpUrl(origin), KEY_PLACEHOLDER),
    hint: 'In Claude: Settings, Connectors, Add custom connector. Results then come with charts.',
  },
  cursor: {
    label: 'Cursor / Windsurf',
    code: cursorSnippet,
    hint: 'Paste into .cursor/mcp.json to give your editor\u2019s agent every tool.',
  },
  curl: {
    label: 'HTTP / curl',
    code: curlSnippet,
    hint: 'Every MCP tool is also a typed JSON endpoint under /api/v1/tools/<name>.',
  },
};

export function HowItWorks() {
  const [activeStep, setActiveStep] = useState<StepId>('write');
  const [clientTab, setClientTab] = useState<ClientTab>('claude');

  const step = STEPS.find((s) => s.id === activeStep) ?? STEPS[0];
  const origin = useOrigin();
  const client = CLIENTS[clientTab];

  return (
    <section id="agents" className="py-20 sm:py-28" aria-labelledby="how-title">
      <div className="container-page">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div className="rise max-w-2xl">
                        <h2 id="how-title" className="display text-title">
              Your agent does the work. You keep the say.
            </h2>
            <p className="mt-3 text-sm leading-6 text-muted">
              Claude, Codex, Cursor, Gemini or any other agent that speaks MCP. Connect it once, then ask in your own words.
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
                  className={`flex w-full gap-4 rounded-card border p-5 text-left transition-colors duration-(--dur-fast) ${
                    selected
                      ? 'border-accent/60 bg-surface'
                      : 'border-border bg-surface/50 hover:border-muted hover:bg-surface'
                  }`}
                >
                  <span
                    className={`grid h-9 w-9 shrink-0 place-items-center rounded-button border font-mono text-xs font-semibold nums ${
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
                <span className="font-mono text-micro text-accent-text">{step.artifactBadge}</span>
              </div>
              <pre className="overflow-x-auto bg-bg p-5 font-mono text-xs leading-6 text-text">
                <code>{step.code}</code>
              </pre>
            </div>
          )}
        </div>

        <p className="mt-6 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-card border border-border bg-surface/50 px-5 py-4 text-sm">
          <Bot aria-hidden="true" className="h-5 w-5 text-accent-text" />
          <span className="font-medium">No agent of your own?</span>
          <span className="text-muted">One that lives in Cognis and works for you around the clock.</span>
          <span className="ml-auto text-muted">Coming soon</span>
        </p>

        <div id="mcp-setup" className="mt-10 overflow-hidden rounded-card border border-border bg-surface">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-3.5">
            <div className="flex flex-wrap items-center gap-3">
              <div>
                <h3 className="text-sm font-semibold">Connect over MCP or HTTP</h3>
                <p className="text-xs text-muted">{client.hint}</p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div role="tablist" aria-label="MCP client format" className="inline-flex rounded-item border border-border bg-bg p-0.5">
                {(['claude', 'cursor', 'curl'] as const).map((tab) => (
                  <button
                    key={tab}
                    type="button"
                    role="tab"
                    aria-selected={clientTab === tab}
                    onClick={() => setClientTab(tab)}
                    className={`rounded-input px-2.5 py-1 text-xs font-medium transition-colors duration-(--dur-fast) ${
                      clientTab === tab ? 'bg-accent text-accent-ink' : 'text-muted hover:text-text'
                    }`}
                  >
                    {CLIENTS[tab].label}
                  </button>
                ))}
              </div>
              <CopyButton value={client.code(origin)} label="Copy snippet" />
            </div>
          </div>
          <pre className="overflow-x-auto bg-bg p-5 font-mono text-xs leading-6 text-muted">
            <code>{client.code(origin)}</code>
          </pre>
        </div>
      </div>
    </section>
  );
}
