// The lite paper's text, for its page. The PDF is made from design/paper/build.mjs: change both together.

export type Status = 'now' | 'off' | 'next';
export type FigureName = 'luck' | 'rounds' | 'size';
export type Block =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'head'; readonly text: string }
  | { readonly kind: 'list'; readonly items: readonly string[] }
  | { readonly kind: 'cards'; readonly items: readonly (readonly [title: string, body: string])[] }
  | { readonly kind: 'rows'; readonly head: readonly [string, string]; readonly rows: readonly (readonly [name: string, body: string, status?: Status])[] }
  | { readonly kind: 'formula'; readonly text: string; readonly note: string }
  | { readonly kind: 'figure'; readonly name: FigureName; readonly caption: string }
  | { readonly kind: 'code'; readonly text: string };
export interface Section {
  readonly id: string;
  readonly nav: string;
  readonly title: string;
  readonly lead: string;
  readonly blocks: readonly Block[];
}

const text = (t: string): Block => ({ kind: 'text', text: t });
const head = (t: string): Block => ({ kind: 'head', text: t });

export const PAPER_DATE = 'January 2027';
export const PAPER_PDF = '/cognis-lite-paper.pdf';

export const SECTIONS: readonly Section[] = [
  {
    id: 'idea',
    nav: 'The idea',
    title: 'The missing middle of agentic trading',
    lead: 'A language model can write a strategy in a minute and send an order in a second. What it lacks is everything a trading desk puts between those two acts: clean data, a test that cannot be gamed, a measured edge, a position size, a risk officer and a record.',
    blocks: [
      text('Cognis is that missing middle. It gives an agent each of those things as a primitive: a small tool with a defined input, a defined output and a rule it can never break. The agent assembles them into a strategy, monitors it and executes it. The person owns the account, sets the limits and gives the final yes.'),
      {
        kind: 'cards',
        items: [
          ['Edge is measured', 'Every idea is reduced to one number, its expected value per unit of risk after costs, with how sure that number is.'],
          ['Proof is enforced', 'The newest fifth of history is sealed. No tool shows it to a person or an agent until the one test that counts.'],
          ['Authority is split', 'The agent researches, tests, runs and tightens. You set the limits, hold the keys and press go.'],
        ],
      },
      head('What we mean by agentic trading'),
      text('A trading bot repeats a rule. An agentic trading system decides which rule is worth running, shows why, notices when it stops working and goes back to look for a better one. That is a loop, and it is only safe if each step can be checked by someone who did not take it.'),
    ],
  },
  {
    id: 'gap',
    nav: 'The gap',
    title: 'Access is solved. Judgement is not.',
    lead: 'In 2026 the big platforms let AI agents in. An agent can now read a market and place an order in seconds. What it needs now is proof.',
    blocks: [
      {
        kind: 'rows',
        head: ['What we know', 'The number'],
        rows: [
          ['Few get paid', 'Of 100,000 traders at ten prop firms, 7% ever reached a payout'],
          ['Backtests flatter', 'Across 888 strategies, how good the backtest looked explained less than 2.5% of how they did afterwards'],
          ['Most retail accounts lose', 'Between 74% and 89% of European retail CFD accounts lost money'],
          ['Tools do not talk', 'Charts, a research platform and a bot host come to about $128 a month at list price, and none of them knows what the others did'],
          ['People are already asking AI', 'In a survey of 1,000 US retail investors, 53% used AI for investing, and 32% would let it trade without approving each order'],
        ],
      },
      text('The last number matters most when set beside the second. People are about to hand agents real authority, on the strength of tests that say almost nothing about what comes next.'),
      head('What is missing, and what we put there'),
      {
        kind: 'rows',
        head: ['Gap', 'What Cognis does'],
        rows: [
          ['Strategies run on hope', 'Every prop and perps strategy is proven on unseen prices first. New tokens prove themselves on live ones'],
          ['Every market is its own silo', 'One agent, one strategy file and one log across prop accounts, perps and new tokens'],
          ['An agent gets all the power or none', 'The agent does the work inside limits you set, and you press go'],
          ['It is costly to begin', 'Free to start, with no venue account, no deposit and no code'],
          ['You take the whole platform or nothing', 'Small tools that each do one thing. Use one, or build a desk from all of them'],
        ],
      },
      text('Other platforms now let an agent connect: TradingView, QuantConnect, Composer and Hummingbot among them. Cognis makes it prove the trade first. We have not found a forced test on unseen prices in the public pages of the nine others we read, nor one path across these three kinds of market.'),
      head('Where the numbers come from'),
      text('Prop payouts: FPFX Tech data reported by Finance Magnates, 2024. Backtests: the Quantopian study of 888 US share strategies, 2016, as summarised by Quantpedia. CFD accounts: ESMA, 2018. Tool prices: TradingView Plus, QuantConnect Researcher and 3Commas Pro on their own pages, 2 January 2027; an example, not an average. Survey: Bridgewise, November 2026, a company that sells AI.'),
    ],
  },
  {
    id: 'evidence',
    nav: 'The guarantees',
    title: 'Six things Cognis guarantees, and why they hold',
    lead: 'A chart can be lucky. A rule built into the system cannot. Each of these holds for every strategy, every agent and every account, because of arithmetic or because the code allows nothing else.',
    blocks: [
      {
        kind: 'rows',
        head: ['Guarantee', 'Why it holds'],
        rows: [
          ['Nobody can train on the answer', 'The newest fifth of history is removed from every chart, test and tool before an agent sees anything. What is never shown cannot be fitted to'],
          ['Luck does not pass for skill', 'The bar rises with every version tried, by √(2 ln N). Try 144 versions and the best has to score 3.2, not 1'],
          ['Our stop comes before theirs', 'Every limit sits inside the firm’s. At the standard 0.5% risk, three full losses cost 1.5% and end the day, half of a 3% daily limit'],
          ['Size never outruns the evidence', 'Cognis bets a quarter of Kelly, cut again by how sure the record is. The result can only make a trade smaller'],
          ['An order is never sent twice', 'It is written down before it is sent. The tests crash the system at every write and check what survived'],
          ['Your agent works for you', 'Raising the limits of a running strategy, moving money and going live are not in its tools. There is nothing to talk it into'],
        ],
      },
      head('What a quarter of Kelly buys you'),
      { kind: 'formula', text: 'chance of ever halving = ½^(2/f − 1)', note: 'f is the share of the Kelly bet. At full Kelly, f = 1, it is 50%. At a quarter, f = ¼, it is under 1%. Growth is f × (2 − f) of the most possible, so a quarter keeps 44% of it. Holds for many small bets with a known edge (Thorp, 2006), which is why Cognis then cuts again for doubt.' },
      text('That is the trade we make on your behalf: a little under half the speed, for about a sixtieth of the chance of losing half the account.'),
      head('How we check ourselves'),
      text('Cognis is held to 233 written rules about what must never happen. Its tests try to break them with more than 248,000 random cases, on top of the crashes and network failures we cause on purpose. Any backtest can be replayed from its record, and the same prices and rules give the same result, to the cent.'),
    ],
  },
  {
    id: 'system',
    nav: 'The system',
    title: 'One loop, eight primitives',
    lead: 'An agent connects over MCP or HTTP. Its tools make one loop that runs from raw market data to a closed trade and back: sense, detect, assemble, shape, stress, prove, size, execute.',
    blocks: [
      {
        kind: 'rows',
        head: ['Primitive', 'What the agent gets'],
        rows: [
          ['Market state', 'Bars from five minutes to four hours, book depth and imbalance, funding, Solana pool prices and fees', 'now'],
          ['Pattern detection', 'Seven patterns, each with its record, its base rate and whether the gap is more than luck', 'now'],
          ['Cross-pool edge', 'The gap between two pools for the same pair, net of both fees', 'now'],
          ['Strategy file', 'One language for perps, prop accounts and new tokens. It is read, never run as code', 'now'],
          ['Edge shape', 'Up to 144 versions over as many as four variables, with noise marked', 'now'],
          ['Scenarios', 'Real bars replayed with a bad event in them, beside the same bars without it', 'now'],
          ['Live-price execution', 'Real market prices, modelled fees and slippage, a stop on every trade', 'now'],
          ['Real orders', 'Prop account orders, and Solana trades signed in the owner’s wallet', 'off'],
          ['Order flow signals', 'Order-flow imbalance, flow toxicity, spread mean reversion', 'next'],
        ],
      },
    ],
  },
  {
    id: 'edge',
    nav: 'Edge',
    title: 'Edge is expected value that survives its costs',
    lead: 'Win rate is a story. Expected value is the measure. Cognis scores every trade in R: what it made after costs, divided by what its stop would have lost.',
    blocks: [
      { kind: 'formula', text: 'EV = p × W − (1 − p) × L − costs', note: 'p is how often it wins, W the average win and L the average loss before costs, all in R. A strategy that wins four trades in ten, making 2 R and losing 1 R, has an EV of +0.2 R before costs.' },
      text('R makes unlike things comparable. A breakout in gold and a token ten minutes old are judged on one scale, so an agent can rank everything it knows by what a unit of risk earns.'),
      head('Is it an edge, or a coincidence?'),
      text('For each pattern Cognis counts how often price then went its way, how often price does that anyway, and whether the difference is larger than chance explains. The answer comes back in four plain grades: too few to say, no better than usual, better than usual, worse than usual.'),
      head('The price of trying'),
      text('An agent can test a thousand ideas before lunch, and the best of a thousand worthless ones looks excellent. So the bar rises with every version tried. One test with a score of 2 is interesting. The best of 144 tests has to pass 3.2 before it means anything.'),
      { kind: 'figure', name: 'luck', caption: 'The score the best of N tests must pass: √(2 ln N).' },
    ],
  },
  {
    id: 'shape',
    nav: 'Edge shape',
    title: 'A real edge has a shape',
    lead: 'A single good backtest is a point. Move its variables a little and see what happens: a real edge is a plateau, and an overfitted one is a spike.',
    blocks: [
      text('The optimiser spreads its tests evenly across as many as four variables, inside bounds the agent or the person picks. The aim is a wide area that holds up, because the market will never repeat the exact settings that won.'),
      text('Each version is marked when it has too few trades, when one trade made all the profit, or when it earned in only one stretch of the period. Every result can be opened and checked trade by trade.'),
      head('When the shape changes'),
      text('Results are also split by the market they happened in: rising, falling or sideways. An edge that lives in only one of them is still useful, as long as the agent knows which. Next, a running strategy will be compared with its own shape all the time, and flagged when it drifts off the plateau it was approved on.'),
    ],
  },
  {
    id: 'proof',
    nav: 'Proof and size',
    title: 'Proven on data nobody has seen',
    lead: 'Three rounds walk forward through time. In each, size is set on older bars and tested on newer ones. The rules never change between rounds.',
    blocks: [
      { kind: 'figure', name: 'rounds', caption: 'Oldest bars on the left. The sealed fifth is played once, last.' },
      text('A strategy passes if it has positive EV over at least 10 test trades, then again over at least 3 trades on the sealed fifth, without breaking an account limit in either. The sealed part is opened only for a strategy that has already earned it.'),
      text('Then comes the part no history can stand in for: at least twelve hours in the live market. New tokens have no history to replay, so for them the trial also asks for ten closed trades and a profit after costs.'),
      head('Size follows evidence'),
      text('Kelly’s formula gives the bet that grows an account fastest when the edge is known exactly. It never is. Cognis takes a quarter of Kelly, then cuts it again by how sure the record is.'),
      { kind: 'formula', text: 'risk = ¼ × E[R] / E[R²] × (1 − 1/t²)', note: 't is the average trade over its standard error. At t = 1 or less, there is no Kelly sizing at all.' },
      { kind: 'figure', name: 'size', caption: 'How much of quarter Kelly is used, as the record grows surer (t from 0 to 5).' },
      text('The result can only make a position smaller than the owner’s limits allow, never larger. A new record starts at 0.1% of the account and grows as the evidence does.'),
    ],
  },
  {
    id: 'execution',
    nav: 'Execution',
    title: 'The agent proposes. The limits dispose.',
    lead: 'Every entry carries a stop. It then has to fit three sets of limits an agent cannot loosen: the owner’s guardrails, the venue’s own rules, and a loss line that ends the run.',
    blocks: [
      {
        kind: 'list',
        items: [
          'Loss limits sit inside the venue’s own, so Cognis stops before the account breaks.',
          'While a run is on, limits can be tightened but never loosened.',
          'An order is written down before it is sent, so a crash cannot send it twice.',
          'Venue keys are encrypted at rest and never shown to an agent.',
          'For Solana trades, Cognis prepares and the owner’s wallet signs.',
          'Every signal, decision, fill and exit is kept in one log. An agent’s notes carry its own name, and it cannot write a fill.',
        ],
      },
      { kind: 'code', text: 'name = "Quiet breakout"\nuniverse = ["BTC", "ETH", "SOL", "GOLD"]\ntimeframe = "1h"\n\nspan = param(48, min=12, max=150, step=6)\ntop  = highest(high, span)[1]\ncalm = atr(12) / atr(100)\n\ndef on_bar():\n    if signal("quiet", calm[1] <= 1) and signal("breaks out", close > top):\n        go_long(stop=1.5, target=4.5, trail=1, hold=96)' },
      head('Next: the execution vault'),
      text('Letting an agent act for hours while its owner sleeps needs more than an encrypted key. The vault is where that authority will live. It is a design today, with five rules it has to meet before it opens:'),
      {
        kind: 'rows',
        head: ['Rule', 'What it means'],
        rows: [
          ['Your account', 'Money stays at the venue or in your wallet. Cognis never pools it.'],
          ['Trade only', 'A key that can withdraw is refused where the venue lets us tell.'],
          ['Policy first', 'Market, size, loss and time limits are checked inside the vault, before anything is signed.'],
          ['Agents hold nothing', 'An agent sends an intent. It never sees a key or a signature it could reuse.'],
          ['One switch', 'The owner can revoke it at once, and an authority nobody renews runs out by itself.'],
        ],
      },
    ],
  },
  {
    id: 'markets',
    nav: 'Markets',
    title: 'If it has order flow, price discovery and volatility, it can be traded here',
    lead: 'Cognis is not built around an asset class. It asks three things of a market, and everything above works on whatever says yes.',
    blocks: [
      {
        kind: 'rows',
        head: ['Venue', 'What trades there'],
        rows: [
          ['Garuda', 'Prop accounts: crypto, stocks, currencies, commodities. On live prices', 'now'],
          ['Phoenix', 'Perpetual futures on Solana. On live prices', 'now'],
          ['Pump.fun', 'New Solana tokens. On live prices', 'now'],
          ['Meteora, Raydium', 'Solana liquidity pools. Read only', 'now'],
          ['Hyperliquid, Drift, Jupiter Perps', 'Perpetual futures', 'next'],
          ['Epicentral', 'Options', 'next'],
          ['Orca, Kamino', 'Liquidity provision', 'next'],
          ['HyroTrader, Breakout, FTMO', 'Prop accounts', 'next'],
          ['Polymarket, Kalshi', 'Prediction markets', 'next'],
        ],
      },
      head('Next: bring your own venue'),
      text('A venue is an adapter that answers the same questions: what trades, at what price, how deep, under which rules, and how an order is placed. That contract will open to agents. An agent describes a venue’s API, Cognis runs the adapter against a fixed set of checks, and it starts read only. It then earns live prices, and later real orders, the same way a strategy does.'),
    ],
  },
  {
    id: 'data',
    nav: 'Data',
    title: 'See the orders, not only the price',
    lead: 'Edge decays fastest where everyone reads the same chart. The next advantage is deeper data, and an agent that remembers what it saw.',
    blocks: [
      {
        kind: 'rows',
        head: ['Level', 'What it shows'],
        rows: [
          ['L1', 'Best bid and offer: where the market is right now', 'now'],
          ['L2', 'Size at each price: depth, spread and imbalance, read as of one moment. Recording its history comes next', 'now'],
          ['L3', 'Every single order: queue position, cancels, orders that refill, and how much of the book is real', 'next'],
          ['L4', 'Every order, and the account behind it. Only some onchain venues reveal this; Hyperliquid is one', 'next'],
        ],
      },
      head('Private event datasets'),
      text('Each team’s agents will be able to store what they observe as events: a listing, a liquidation run, a large wallet moving, a headline. Every event is stamped with when it was known, so no test can look ahead. The dataset stays private to its owner.'),
      head('Compute close to the market'),
      text('Cognis now steps strategies on bars of five minutes and up, and most delay for a user is the network. Faster edges need agents hosted in our cloud, placed in the region nearest each venue, and dedicated or bring-your-own RPC endpoints. We will publish the delay we measure for each venue, and promise no number before then.'),
    ],
  },
  {
    id: 'hosted',
    nav: 'Hosted agents',
    title: 'An agent with a goal, a vault and a way to change its tools',
    lead: 'Right after live trading, Cognis runs the agent for you. It gets a goal, its own vault and a budget, and it trades while you sleep. This part is designed and comes next in line.',
    blocks: [
      {
        kind: 'rows',
        head: ['Part', 'What it is'],
        rows: [
          ['A goal', 'One sentence, a measure, a deadline, and a loss that ends it. A goal never counts as permission to loosen a limit', 'next'],
          ['A vault', 'Its own account and limits. Your money stays in your wallet or at the venue, and its right to trade runs out unless you renew it', 'next'],
          ['Adapters', 'How to read and trade one market. An agent can copy one and change it. Every change passes the same checks again, read only first', 'next'],
          ['A memory', 'What it tried and what it learned, so every search starts further ahead', 'next'],
          ['A budget', 'What it may spend on thinking in a month, set by you', 'next'],
        ],
      },
      head('Cheap enough to give everyone one'),
      text('An agent spends most of its life waiting. Waking it, keeping its memory and calling our tools for 30 seconds every 15 minutes comes to about 14 cents a month at today’s prices. Only code it wrote itself needs a sandbox: a small virtual machine with no internet and no keys inside. Even running all day, that adds less than a dollar.'),
      text('The model is the real cost: from about $1 a month for a small one that wakes each hour, to $70 for a larger one every 15 minutes. So an agent will wake when something happens, ask a small model whether it matters, and call a larger one only if it does.'),
      head('The order we will build it'),
      { kind: 'list', items: ['Live trading, with the execution wallet every agent will use', 'A goal and a budget for each agent', 'Its own vault, with several agents side by side', 'Adapters it can copy, improve and prove'] },
    ],
  },
  {
    id: 'moat',
    nav: 'Why it lasts',
    title: 'Models will be rented. Evidence compounds.',
    lead: 'Any team can call the same language model tomorrow. What is hard to copy is a system where every claim about a strategy can be checked, and a record that grows with every run.',
    blocks: [
      {
        kind: 'rows',
        head: ['Layer', 'Why it gets harder to copy'],
        rows: [
          ['The proof standard', 'One set of gates for every strategy, agent and venue. A result from Cognis means the same thing whoever made it.'],
          ['The decision log', 'Signals, choices, trades passed over and outcomes, in one format. It shows which signals pay and which only look good.'],
          ['The language', 'A strategy file carries its variables, bounds and named signals. Agents can write it, people can read it, and it moves between venues.'],
          ['The adapter contract', 'Each new venue makes every existing strategy more useful, and each new strategy makes every venue more useful.'],
          ['Delegated authority', 'Limits an agent cannot widen are what let an owner give it more to do.'],
        ],
      },
      head('How Cognis can earn'),
      text('Proving a strategy is free. Cognis will earn from three places once live trading opens: paid plans for speed, capacity and hosted agents; referral fees from venues, always disclosed; and a share when an author sells access to a proven strategy.'),
    ],
  },
];
