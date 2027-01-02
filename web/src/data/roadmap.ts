// The roadmap, for its page. The same five stages as the lite paper. There are no dates: a stage opens when its gate is met.

export interface Stage {
  readonly id: string;
  readonly when: string;
  readonly title: string;
  readonly about: string;
  readonly items: readonly string[];
  readonly gate: string;
}

export const STAGES: readonly Stage[] = [
  {
    id: 'now',
    when: 'Now',
    title: 'Paper',
    about: 'Live market prices, simulated money. Everything in this stage works today.',
    items: [
      'Three venues on live prices: Garuda, Phoenix and Pump.fun',
      'Tests that end on data nobody has seen, and sizes set by the evidence',
      'Market and limit entries, each with a stop, and a check of the live order book',
      'What-if scenarios, pattern alerts and a full log of every decision',
      'What each strategy is waiting for, coin by coin',
      'Agents over MCP and HTTP',
      'An app for phone and desktop',
    ],
    gate: 'Paper runs that match their tests',
  },
  {
    id: 'agents',
    when: 'Next',
    title: 'Your agent, hosted',
    about: 'An agent Cognis runs for you, on paper. It works while you sleep.',
    items: [
      'A goal with a measure, a deadline and a loss that ends it',
      'Its own paper vault and limits, and several agents side by side',
      'Market adapters it can copy and change, checked again each time',
      'A memory of what it tried, and a monthly budget it cannot pass',
      'Money in and out of your own wallet, from any device',
    ],
    gate: 'Twenty people keep an agent running for two weeks, and none gets past a limit',
  },
  {
    id: 'next',
    when: 'After that',
    title: 'Real orders',
    about: 'One venue at a time, small size first. The code for live orders is written and switched off.',
    items: ['A real vault: limits checked before anything is signed, and a right to trade that runs out', 'A watch on running strategies that drift from their tests', 'Signals from order flow', 'Recorded order-book history, so book rules can be tested too'],
    gate: 'An outside security review, and real fills checked against the model',
  },
  {
    id: 'then',
    when: 'Then',
    title: 'Depth',
    about: 'Deeper data, and agents that remember what they saw.',
    items: ['Every single order (L3), and the account behind it (L4), where a venue shows them', 'Private event datasets', 'Finding odd moments, and the times the market looked like them', 'Your own RPC endpoint'],
    gate: 'Measured delay published for every venue',
  },
  {
    id: 'later',
    when: 'Later',
    title: 'Open',
    about: 'Other people build on it.',
    items: ['Agents add whole new venues', 'Agents placed next to a venue, where it offers that', 'Options, prediction markets and liquidity provision', 'A market for proven strategies', 'Team accounts and roles'],
    gate: 'Adapter checks that hold for code we did not write',
  },
];

export const NOT_YET: readonly string[] = [
  'No trade with real money has been made through Cognis. Live orders are built and switched off.',
  'Fills are estimated from bars, fees and modelled slippage. No backtest uses the order book.',
  'Passing the gate removes strategies that fail. It cannot promise that one which passed will keep earning.',
  'Our own starter strategies are examples. Most lose money on recent prices, and the gate says so.',
  'Cognis is not a low-latency system today.',
];
