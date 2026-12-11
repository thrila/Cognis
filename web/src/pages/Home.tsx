import type { ReactNode } from "react";
import { ArrowRight, Cpu, Droplet, Zap, type LucideIcon } from "lucide-react";
import { Footer, Link, Logo, ThemeSwitch } from "../components/shell.js";
import { Button } from "../components/ui.js";

// Home (docs/ui-spec.md "Home"): what Cognis is, in one screen, then how to start.

const TILES: readonly { icon: LucideIcon; title: string; body: string; to: string; link: string }[] = [
  { icon: Droplet, title: "Real pools", body: "Long-tail Solana pools recorded second by second from CoinGecko: real prices, real thin liquidity.", to: "/app/pools", link: "See the pools" },
  { icon: Zap, title: "Injected shocks", body: "Rugs, wicks, drained pools, fake volume and stale feeds, placed where you choose.", to: "/app/scenarios", link: "See the scenarios" },
  { icon: Cpu, title: "Any agent via MCP", body: "Claude, Cursor or any MCP client writes the strategy, runs it and reads the report.", to: "/app/connect", link: "Connect an agent" },
];

const CONFIG = `{
  "mcpServers": {
    "cognis": {
      "url": "https://<your-cognis-host>/mcp",
      "headers": { "Authorization": "Bearer cg_…" }
    }
  }
}`;

/** An illustration, not data: the shape of one strategy's equity in a calm and a stormy market. */
function TwoWorlds(): ReactNode {
  const calm = "M0,70 L40,66 L80,62 L120,64 L160,55 L200,50 L240,46 L280,40 L320,36";
  const storm = "M0,70 L40,68 L80,64 L120,66 L140,64 L150,104 L200,108 L240,112 L280,110 L320,114";
  return (
    <svg viewBox="0 0 320 130" className="h-auto w-full" role="img" aria-labelledby="tw-t">
      <title id="tw-t">Illustration: the same strategy's equity climbs in a calm market and falls sharply at a rug pull in a stormy one.</title>
      <rect x="140" y="0" width="180" height="130" fill="#FF3B30" opacity="0.16" />
      <path d={calm} fill="none" stroke="#0a84ff" strokeWidth="2.5" />
      <path d={storm} fill="none" stroke="#ff9f0a" strokeWidth="2.5" strokeDasharray="6 4" />
    </svg>
  );
}

export function HomePage(props: { signedIn: boolean }): ReactNode {
  const start = props.signedIn ? "/app/runs" : "/app/sign-in";
  return (
    <div className="flex min-h-full flex-col bg-bg">
      <header className="glass sticky top-0 z-30 flex h-12 items-center gap-3 border-b border-border px-4">
        <Logo to="/" />
        <nav aria-label="Site" className="ml-auto flex items-center gap-2">
          <ThemeSwitch />
          <Button kind="ghost" href={start}>
            {props.signedIn ? "Open the app" : "Sign in"}
          </Button>
        </nav>
      </header>

      <main id="canvas">
        <section className="mx-auto max-w-4xl px-6 pt-20 pb-16 text-center sm:pt-28">
          <h1 className="text-[40px] font-semibold leading-[44px] tracking-[-0.02em] text-balance sm:text-[56px] sm:leading-[60px]">
            Break your agent{" "}
            <span className="bg-gradient-to-r from-accent to-series-3 bg-clip-text text-transparent">before the market does.</span>
          </h1>
          <p className="mx-auto mt-5 max-w-2xl text-[19px] leading-[28px] text-text-2 text-pretty">Stress-test trading agents on live long-tail Solana markets, with rugs, wicks and drained pools on demand.</p>
          <div className="mt-8 flex flex-wrap justify-center gap-3">
            <Button kind="primary" size="large" href={props.signedIn ? "/app/connect" : "/app/sign-in"}>
              Connect an agent
            </Button>
            <Button kind="secondary" size="large" href="#how">
              See how it works
            </Button>
          </div>
        </section>

        <section aria-labelledby="worlds-h" className="bg-[#0B0B0C] px-6 py-16 text-[#F5F5F7]">
          <div className="mx-auto grid max-w-5xl items-center gap-10 md:grid-cols-2">
            <div>
              <h2 id="worlds-h" className="text-[32px] font-semibold leading-[38px]">
                Same strategy. Two worlds.
              </h2>
              <p className="mt-3 text-[17px] leading-[26px] text-[#C7C7CC]">
                Replay one recorded market twice: once calm, once with a rug in the middle. The gap between the two curves is the risk your agent has not seen yet. Every run gets a stress score and a proof on Solana devnet.
              </p>
              <ul className="mt-4 space-y-1 text-[15px]">
                <li>
                  <span aria-hidden className="mr-2 inline-block h-0.5 w-5 bg-[#0a84ff] align-middle" />
                  Calm
                </li>
                <li>
                  <span aria-hidden className="mr-2 inline-block h-0.5 w-5 border-t-2 border-dashed border-[#ff9f0a] align-middle" />
                  Rug storm
                </li>
              </ul>
            </div>
            <TwoWorlds />
          </div>
        </section>

        <section aria-label="What you get" className="mx-auto grid max-w-5xl gap-4 px-6 py-16 md:grid-cols-3">
          {TILES.map((t) => {
            const Icon = t.icon;
            return (
              <article key={t.title} className="card p-5">
                <Icon aria-hidden size={24} strokeWidth={1.75} className="text-accent" />
                <h2 className="mt-3 text-[19px] font-semibold">{t.title}</h2>
                <p className="mt-1 text-text-2">{t.body}</p>
                <Link to={props.signedIn ? t.to : "/app/sign-in"} className="mt-3 inline-flex items-center gap-1 text-accent hover:underline">
                  {t.link}
                  <ArrowRight aria-hidden size={14} />
                </Link>
              </article>
            );
          })}
        </section>

        <section id="how" aria-labelledby="how-h" className="mx-auto max-w-5xl scroll-mt-16 px-6 pb-20">
          <h2 id="how-h" className="text-[32px] font-semibold leading-[38px]">
            How it works
          </h2>
          <div className="mt-6 grid gap-8 md:grid-cols-2">
            <ol className="space-y-5">
              {[
                ["Sign in and make a key", "Sign in with a Solana wallet, then make an API key for your agent."],
                ["Add Cognis to your agent", "Paste the MCP config into Claude Desktop, Cursor or any MCP client."],
                ["Ask it to break itself", "Your agent writes a strategy, runs it under a rug storm and reads why it lost."],
              ].map(([title, body], i) => (
                <li key={title} className="flex gap-4">
                  <span aria-hidden className="flex size-8 shrink-0 items-center justify-center rounded-full bg-accent text-[15px] font-semibold text-accent-text">
                    {i + 1}
                  </span>
                  <div>
                    <h3 className="text-[17px] font-semibold">{title}</h3>
                    <p className="text-text-2">{body}</p>
                  </div>
                </li>
              ))}
            </ol>
            <pre tabIndex={0} aria-label="Example MCP config" className="overflow-auto card p-4 font-mono text-[13px] leading-[20px]">
              {CONFIG}
            </pre>
          </div>
        </section>
      </main>
      <Footer wide />
    </div>
  );
}
