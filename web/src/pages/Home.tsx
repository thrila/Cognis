import type { ReactNode } from "react";
import { ChevronRight, Plus } from "lucide-react";
import { AgentLoop, ProofTile, ShockRow, SimWindow, TapeBars, TwoWorlds } from "../components/marketing.js";
import { Link, Logo, ThemeSwitch } from "../components/shell.js";
import { Button } from "../components/ui.js";

// Home (docs/ui-spec.md "Home"), Apple-style: one plain headline, short copy, plenty of space,
// one big picture per section, and each section making a single point. Cognis stress-tests a
// trading strategy; the person's AI agent is how the testing gets done in minutes.

const CONFIG = `{
  "mcpServers": {
    "cognis": {
      "url": "https://<your-cognis-host>/mcp",
      "headers": { "Authorization": "Bearer cg_…" }
    }
  }
}`;

const STEPS: readonly { title: string; body: string; art: ReactNode }[] = [
  { title: "A real market.", body: "Long-tail Solana pools, recorded second by second from CoinGecko. Real prices, real thin liquidity.", art: <TapeBars /> },
  { title: "Broken on purpose.", body: "Rugs, drained pools, wicks, fake volume and frozen feeds, placed exactly where you want them.", art: <ShockRow /> },
  { title: "A result you can check.", body: "P&L, drawdown, how it handled each shock, and a stress score. Same inputs, same report, every time.", art: <ProofTile /> },
];

const FAQ: readonly [string, string][] = [
  ["Is this real money?", "No. Every trade is simulated against recorded market data. Nothing touches your wallet or any exchange."],
  ["Do I need to code?", "No. You describe the strategy to your AI agent (Claude, Cursor or any MCP client). It writes the rules, and Cognis shows them back to you in plain sentences so you can check it understood."],
  ["How do I sign in?", "With GitHub, Google or a Solana wallet. A wallet is only a login: you sign a one-line message to prove the address is yours, with no transaction, no fee and no access to your funds. You can paste an API key instead."],
  ["Why trust the results?", "A run is deterministic. The same market, shocks, strategy and seed always give the same report, and its hash is written to Solana devnet so anyone can replay it and check."],
  ["Will it find me a winning strategy?", "It shows you which versions of your strategy survive. Studies keep test markets hidden until the end, so a lucky streak does not pass for skill. It is not a promise of profit."],
];

const TITLE = "text-[32px] font-semibold leading-[38px] tracking-[-0.015em] text-balance sm:text-[48px] sm:leading-[52px]";
const LEAD = "text-[19px] leading-[28px] text-text-2 text-pretty";

/** Apple's "Learn more ›" text link. */
function More(props: { href: string; children: ReactNode }): ReactNode {
  return (
    <a href={props.href} className="inline-flex items-center gap-0.5 text-[17px] text-accent hover:underline">
      {props.children}
      <ChevronRight aria-hidden size={16} strokeWidth={2} />
    </a>
  );
}

export function HomePage(props: { signedIn: boolean }): ReactNode {
  const start = props.signedIn ? "/app/runs" : "/app/sign-in";
  const connect = props.signedIn ? "/app/connect" : "/app/sign-in";
  return (
    <div className="flex min-h-full flex-col bg-bg">
      <header className="glass sticky top-0 z-30 border-b border-border">
        <div className="mx-auto flex h-12 max-w-6xl items-center gap-6 px-6">
          <Logo to="/" />
          <nav aria-label="Site" className="ml-auto flex items-center gap-5 text-[13px] text-text-2">
            <a href="#how" className="hidden hover:text-text sm:inline">
              How it works
            </a>
            <a href="#agents" className="hidden hover:text-text sm:inline">
              Agents
            </a>
            <a href="#faq" className="hidden hover:text-text sm:inline">
              Questions
            </a>
            <ThemeSwitch />
            <a href={start} className="text-text hover:text-accent">
              {props.signedIn ? "Open the app" : "Sign in"}
            </a>
          </nav>
        </div>
      </header>

      <main id="canvas">
        <section className="px-6 pt-20 pb-10 text-center sm:pt-28">
          <p className="text-[21px] font-semibold leading-[28px]">Cognis</p>
          <h1 className="mx-auto mt-2 max-w-4xl text-[40px] font-semibold leading-[44px] tracking-[-0.02em] text-balance sm:text-[56px] sm:leading-[60px]">
            Stress<span className="-mx-[0.05em]">-</span>test your strategy before you risk a cent.
          </h1>
          <p className={`mx-auto mt-5 max-w-2xl ${LEAD}`}>Real Solana markets. Rugs and crashes on demand. Your AI agent runs the tests, so you know where it breaks in minutes.</p>
          <div className="mt-8 flex flex-wrap items-center justify-center gap-x-8 gap-y-4">
            <Button kind="primary" size="large" href={connect}>
              Test a strategy
            </Button>
            <More href="#how">See how it works</More>
          </div>
        </section>

        <section aria-label="Example run" className="px-6 pb-28">
          <div className="mx-auto max-w-4xl">
            <SimWindow />
          </div>
        </section>

        <section aria-labelledby="sim-h" className="bg-surface px-6 py-28 text-center">
          <h2 id="sim-h" className={`mx-auto max-w-3xl ${TITLE}`}>
            Pilots crash in simulators, not planes.
          </h2>
          <p className={`mx-auto mt-4 max-w-2xl ${LEAD}`}>Your strategy should too. The market is real, the disasters are on demand, and losing costs nothing.</p>
        </section>

        <section id="how" aria-labelledby="how-h" className="scroll-mt-12 px-6 py-28">
          <div className="mx-auto max-w-6xl">
            <h2 id="how-h" className={`text-center ${TITLE}`}>
              How it works.
            </h2>
            <ol className="mt-16 grid gap-14 md:grid-cols-3 md:gap-10">
              {STEPS.map((s) => (
                <li key={s.title}>
                  <div className="flex h-20 items-end">{s.art}</div>
                  <h3 className="mt-6 text-[21px] font-semibold leading-[28px]">{s.title}</h3>
                  <p className="mt-2 text-[17px] leading-[26px] text-text-2">{s.body}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <section id="agents" aria-labelledby="loop-h" className="scroll-mt-12 bg-surface px-6 py-28">
          <div className="mx-auto max-w-6xl">
            <div className="mx-auto max-w-3xl text-center">
              <h2 id="loop-h" className={TITLE}>
                Your agent does the grind.
              </h2>
              <p className={`mt-4 ${LEAD}`}>
                Tell it your idea in plain words. It writes the rules, runs them through every storm, reads why they lost and tries again. Then it checks the best version on markets it has never seen.
              </p>
            </div>
            <div className="mt-16">
              <AgentLoop />
            </div>
          </div>
        </section>

        <section aria-labelledby="worlds-h" className="px-6 py-28">
          <div className="mx-auto grid max-w-6xl items-center gap-14 md:grid-cols-2">
            <div>
              <h2 id="worlds-h" className={TITLE}>
                Same strategy. Two worlds.
              </h2>
              <p className={`mt-4 ${LEAD}`}>One market, replayed twice: once calm, once with a rug in the middle. The gap is the risk you have not met yet.</p>
              <dl className="mt-8 flex gap-12">
                <div>
                  <dt className="flex items-center gap-2 text-[13px] text-text-2">
                    <span aria-hidden className="inline-block h-0.5 w-4 bg-[#0a84ff]" />
                    Calm
                  </dt>
                  <dd className="mt-1 text-[40px] font-semibold leading-[44px] num">92</dd>
                </div>
                <div>
                  <dt className="flex items-center gap-2 text-[13px] text-text-2">
                    <span aria-hidden className="inline-block w-4 border-t-2 border-dashed border-[#ff9f0a]" />
                    Rug storm
                  </dt>
                  <dd className="mt-1 text-[40px] font-semibold leading-[44px] text-loss num">41</dd>
                </div>
              </dl>
              <p className="mt-2 text-[12px] text-text-2">Stress score out of 100, example.</p>
            </div>
            <TwoWorlds />
          </div>
        </section>

        <section id="faq" aria-labelledby="faq-h" className="scroll-mt-12 bg-surface px-6 py-28">
          <div className="mx-auto max-w-3xl">
            <h2 id="faq-h" className={`text-center ${TITLE}`}>
              Questions.
            </h2>
            <div className="mt-12 border-t border-border">
              {FAQ.map(([q, a]) => (
                <details key={q} className="group border-b border-border py-5">
                  <summary className="flex cursor-pointer list-none items-center justify-between gap-4 text-[19px] font-semibold leading-[26px]">
                    {q}
                    <Plus aria-hidden size={20} strokeWidth={1.75} className="shrink-0 text-text-2 transition-transform duration-150 group-open:rotate-45" />
                  </summary>
                  <p className="mt-3 max-w-2xl text-[17px] leading-[26px] text-text-2">{a}</p>
                </details>
              ))}
            </div>
          </div>
        </section>

        <section aria-labelledby="start-h" className="px-6 py-28 text-center">
          <h2 id="start-h" className={`mx-auto max-w-3xl ${TITLE}`}>
            Test your first strategy today.
          </h2>
          <p className={`mx-auto mt-4 max-w-xl ${LEAD}`}>Make a key, paste this into Claude Desktop, Cursor or any MCP client, and tell it your strategy.</p>
          <pre tabIndex={0} aria-label="Example MCP config" className="mx-auto mt-10 max-w-xl overflow-auto rounded-[14px] bg-surface p-5 text-left font-mono text-[13px] leading-[20px]">
            {CONFIG}
          </pre>
          <div className="mt-10">
            <Button kind="primary" size="large" href={connect}>
              Connect your agent
            </Button>
          </div>
        </section>
      </main>
      <HomeFooter signedIn={props.signedIn} />
    </div>
  );
}

function HomeFooter(props: { signedIn: boolean }): ReactNode {
  const to = (p: string): string => (props.signedIn ? p : "/app/sign-in");
  const cols: readonly [string, readonly [string, string][]][] = [
    ["Product", [["Pools & tapes", to("/app/pools")], ["Scenarios", to("/app/scenarios")], ["Runs", to("/app/runs")], ["Compare", to("/app/compare")]]],
    ["For agents", [["Connect an agent", to("/app/connect")], ["Strategies", to("/app/strategies")]]],
  ];
  return (
    <footer className="bg-surface px-6 pt-10 pb-12 text-[12px] leading-[18px] text-text-2">
      <div className="mx-auto max-w-6xl">
        <p className="border-b border-border pb-4">
          Simulated results on recorded market data. No real funds move. Run proofs are on Solana devnet. Market data by{" "}
          <a className="text-accent hover:underline" href="https://www.coingecko.com/en/api" target="_blank" rel="noreferrer">
            Coingecko API
          </a>
          .
        </p>
        <div className="mt-6 grid gap-8 sm:grid-cols-4">
          {cols.map(([title, links]) => (
            <nav key={title} aria-label={title}>
              <h2 className="font-semibold text-text">{title}</h2>
              <ul className="mt-2 space-y-2">
                {links.map(([label, href]) => (
                  <li key={label}>
                    <Link to={href} className="hover:text-text hover:underline">
                      {label}
                    </Link>
                  </li>
                ))}
              </ul>
            </nav>
          ))}
        </div>
        <p className="mt-8 flex gap-4">
          <span>Cognis</span>
          <a href="/privacy" className="hover:text-text hover:underline">
            Privacy
          </a>
          <a href="/terms" className="hover:text-text hover:underline">
            Terms
          </a>
        </p>
      </div>
    </footer>
  );
}
