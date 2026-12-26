// What happens to a strategy, and what can turn it back at each step.

const STEPS = [
  { title: 'Write it', body: 'Use the builder, or let Claude, Cursor or any MCP client write it. A playbook is plain rules, never code.', gate: 'No stop loss, no playbook. Position size is worked out from it.' },
  { title: 'Test it', body: 'Replay about 90 days of Garuda’s prices with fees and slippage, under every challenge’s limits at once.', gate: 'If it lost money or ran close to a limit, Cognis suggests no challenge.' },
  { title: 'Run it on paper', body: 'Live prices, simulated account. It keeps trading while your laptop is shut.', gate: 'A daily stop, a drawdown stop, a trade cap and a losing-streak pause.' },
  { title: 'Trade the challenge', body: 'Connect your Garuda key and start the exact version you tested.', gate: 'You type a confirmation. One button stops it and closes the trade.' },
] as const;

export function Path() {
  return (
    <section id="how" className="border-b border-border py-16 sm:py-24" aria-labelledby="path-title">
      <div className="container-page grid gap-10 lg:grid-cols-[1fr_1.7fr]">
        <div>
          <h2 id="path-title" className="display text-title">
            Four steps, and something to stop you at each.
          </h2>
          <p className="mt-4 max-w-sm text-[15px] leading-6 text-muted">
            Limits lower the odds of losing an account. They cannot remove them: a fast market can fill past any stop.
          </p>
        </div>
        <ol className="m-0 list-none border-t border-border p-0">
          {STEPS.map((s) => (
            <li key={s.title} className="grid gap-x-8 gap-y-2 border-b border-border py-6 sm:grid-cols-[1fr_1fr]">
              <div>
                <h3 className="text-[19px] font-semibold tracking-tight">{s.title}</h3>
                <p className="mt-1.5 text-[15px] leading-6 text-muted">{s.body}</p>
              </div>
              <p className="border-l-2 border-accent-line pl-4 text-[15px] leading-6 sm:self-center">{s.gate}</p>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
