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
    when: 'Live now',
    title: 'Prove it',
    about: 'Everything an agent needs to find an edge and prove it, on live prices.',
    items: [
      'Three venues on live prices: Garuda, Phoenix and Pump.fun',
      'Tests that end on data nobody has seen, and sizes set by the evidence',
      'Market and limit entries, each with a stop, and a check of the live order book',
      'What-if scenarios, pattern alerts and a full log of every decision',
      '98 tools for any agent, over MCP and HTTP',
      'An app for phone and desktop',
    ],
    gate: 'Strategies that run on live prices the way they tested',
  },
  {
    id: 'next',
    when: 'Next',
    title: 'Live trading',
    about: 'Real orders, from your own wallet or your own venue account. The order code is written. The wallet rails and Garuda’s final API complete it.',
    items: [
      'Deposits and withdrawals in your own wallet, from any device',
      'An execution wallet: limits checked before anything is signed, and a right to trade that runs out',
      'Garuda challenges traded through your own key',
      'Pump.fun trades signed by your own wallet',
      'A watch on running strategies that drift from their tests',
    ],
    gate: 'An outside security review, and real fills checked against the model',
  },
  {
    id: 'agents',
    when: 'Then',
    title: 'Your agent, hosted',
    about: 'An agent Cognis runs for you. It trades while you sleep.',
    items: [
      'A goal with a measure, a deadline and a loss that ends it',
      'Its own vault and limits, and several agents side by side',
      'Market adapters it can copy and improve, checked again each time',
      'A memory of what it learned, and a monthly budget you set',
    ],
    gate: 'Agents that run for weeks inside every limit',
  },
  {
    id: 'then',
    when: 'After that',
    title: 'Depth',
    about: 'Deeper data, and agents that remember what they saw.',
    items: ['Every single order (L3), and the account behind it (L4), where a venue shows them', 'Signals from order flow, and recorded order-book history to test them on', 'Private event datasets', 'Your own RPC endpoint'],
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

/** Where things stand, in a few plain lines. */
export const NOT_YET: readonly string[] = [
  'Cognis runs on live prices today. Live orders are built and open with the next stage.',
  'Test fills include fees and modelled slippage.',
  'Trading carries risk. A proven strategy can still have losing days, which is why every one runs inside limits.',
];
