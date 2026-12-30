# Social pictures and posts

`cards.html` draws every picture. Open it with `?card=<name>&w=<width>&h=<height>` (names: `launch`,
`gap`, `sealed`, `prop`, `meme`, `log`, `failed`, `roadmap`). It draws at half size, so render at a device scale of 2:

```
chrome --headless=new --hide-scrollbars --force-device-scale-factor=2 --window-size=540,540 --screenshot=gap-1080x1080.png "file://$PWD/design/social/cards.html?card=gap&w=1080&h=1080"
```

`images/` has each one square (1080×1080) and wide (1600×900), and `launch` as a story (1080×1920) and
an X header (1500×500).

The version these describe is not live on cognis.thrila.dev as of 29 December 2026. Until it is, a post must say so.

`clips.html` draws the three short clips and `clips.mjs` records them, with the launch film's own music, into
`video/`: `nice -n 19 node design/social/clips.mjs`.

## Posted on X as @davidpereIsHIM, 29 December 2026

X counts "Pump.fun" as a 23-character link, and crops wide pictures beside a video, so square ones were used.

**Where it came from** · `video/pivot.mp4` and `images/story-1080x1080.png`

> Two weeks ago Cognis was my hackathon entry: a crash test for trading agents.
>
> Then: what does an agent do once it survives?
>
> We rebuilt it. Yours writes, tests and paper trades on Garuda, Pump.fun and Phoenix.
>
> New version lands next: cognis.thrila.dev

**The edge** · `video/edge.mp4` and `images/sealed-1080x1080.png`

> Exchanges are handing AI agents an order button. That's access, not an edge.
>
> Cognis gives yours one view of five venues, bad days to break its ideas on, and a final test on history it never saw.
>
> One 8% gap turned −$66 into −$511 (simulated).
>
> It can't go live. Only you can.

**Degens** · `video/degen.mp4` and `images/meme-1080x1080.png`

> Degens, your turn.
>
> Tell your agent what you ape into. It writes the rules and paper trades Pump.fun.
>
> 12 hours, 10 closed trades, profit after costs. Or it stays on paper.
>
> I haven't found another that puts memecoins, perps and prop accounts through one gate.

## Posts for 30 December 2026, not posted

**A. We failed our own strategy** · `failed`

> We built a momentum strategy with limit orders, stops and targets.
>
> On the history we tuned on: +$515 on $5,000.
> On the part it had never seen: about −1%.
>
> Cognis failed it. That's the product.
>
> Simulated. Try yours: cognis.thrila.dev

**B. Roadmap** · `roadmap`

> Our roadmap has no dates. It has gates.
>
> Now: paper trading on live prices.
> Next: real orders, after an outside security review.
> Then: deeper order data.
> Later: agents add their own venues.
>
> cognis.thrila.dev/roadmap

**C. Limit orders** · `log`

> New on Cognis: your agent's strategy can wait for its price.
>
> Market or limit entry, with a stop on every trade. On paper it can also read the live order book first, and skip a trade the book leans against.
>
> The lite paper is up too: cognis.thrila.dev/paper

## Posts

Under 280 characters each, so they fit X. None of these seven has been posted.

**1. Launch** · `launch`

> Your AI agent can trade. Should it?
>
> Cognis lets it write, test and paper trade strategies on its own. It has no tool to go live. That button is yours.
>
> Paper trading first: cognis.thrila.dev

**2. The gap** · `gap`

> Same strategy. Same bars. One 8% gap added.
>
> As it happened: −$66
> With the gap: −$511, and the account is over
>
> It's one of our own starter strategies, on a simulated $5,000 account. Try yours: cognis.thrila.dev

**3. The sealed test** · `sealed`

> Try enough settings and any backtest looks brilliant.
>
> So Cognis hides the newest fifth of history from you and your agent. A strategy plays it once, at the end. If it loses, it doesn't go live.

**4. Prop traders** · `prop`

> A challenge costs money. Finding out your strategy breaks the daily loss limit shouldn't.
>
> Cognis runs it against Garuda's own rules first, on paper, then shows what one bad gap does to the account.

**5. Memecoin traders** · `meme`

> Let your agent watch every new launch. Don't let it spend yet.
>
> On Cognis it trades Pump.fun on paper for 12 hours and closes 10 trades. Only a profit after costs moves it on. Then you decide.

**6. The log** · `log`

> "Why did you take that trade?"
>
> Cognis keeps every signal, decision and fill in order, plus the trades your agent passed on. It can add its reasons. It can't fake a fill.

**LinkedIn, longer** · `launch` wide

> AI agents can now place trades. Very little checks whether they should.
>
> We built Cognis so the checking is not left to the agent, or to the person hoping it works.
>
> An agent connects, writes a strategy as one short file, and tests it with fees and account rules included. Then it has to make money on history nobody has seen, and hold up on live prices for at least twelve hours. It can do all of that alone. It cannot start a live run.
>
> We are launching on paper. No real trade has been placed yet, and most of our starter strategies lose money. Cognis tells you so, which is the point.
>
> If you run agents near real capital, we would like to pilot it with you: david@kierkegaard.space

## Before posting

- Simulated results stay labelled as simulated, in the picture or the post.
- When the Garuda affiliate link exists, any post that carries it says Cognis earns a commission.
- Do not name a venue as a partner unless it has agreed.
