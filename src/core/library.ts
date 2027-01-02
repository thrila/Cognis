// Starting points, as whole files. Each says what it does; none is a recommendation. The site shows
// them, get_playbook_schema returns them, and the tests read every one.

export interface Example {
  readonly id: string;
  readonly title: string;
  readonly idea: string;
  readonly source: string;
}

export const EXAMPLES: readonly Example[] = [
  {
    id: "pullback",
    title: "Trend pullback",
    idea: "Buys a dip, but only in a market that is already rising.",
    source: `"""Buys a dip in a rising market. The stop follows how far price usually travels."""

name = "Trend pullback"
universe = ["BTC", "ETH", "SOL"]
timeframe = "1h"

# Variables: change them here, or pass new values when you test
trend_len = param(120, min=40, max=200, step=10, label="Trend length")
dip = param(38, min=20, max=50, label="Buy when RSI is under")
stop_atr = param(2, min=1, max=5, step=0.25, label="Stop, in ATRs")
reward = param(2, min=1, max=5, step=0.25, label="Target, in stops")

# Risk, in percent of the account
risk_per_trade = 0.5
max_leverage = 3
cooldown = 2

trend = ema(close, trend_len)
heat = rsi(close, 14)
plot(trend, label="Trend")


def on_bar():
    if position.open:
        if close < trend and position.profit > 0:
            go_flat()
        return

    rising = signal("rising", close > trend and slope(trend, 12) > 0)
    cheap = signal("dip", heat < dip)
    if rising and cheap:
        stop = pct(stop_atr * atr(14))
        # The deepest dip goes first when several markets match
        go_long(stop=stop, target=stop * reward, hold=72, score=dip - heat)
`,
  },
  {
    id: "breakout",
    title: "Breakout",
    idea: "Trades a new high or low when the market has gone quiet first.",
    source: `"""Trades the first close outside a quiet range, either way."""

name = "Quiet breakout"
universe = ["BTC", "ETH", "SOL", "SPY", "GOLD"]
timeframe = "1h"

range_len = param(48, min=12, max=150, step=6, label="Range, in bars")
stop_atr = param(1.5, min=0.75, max=4, step=0.25, label="Stop, in ATRs")
reward = param(3, min=1, max=6, step=0.5, label="Target, in stops")
quiet = param(1.0, min=0.6, max=1.6, step=0.05, label="Quiet when under")
shorts = param(True, label="Trade breakdowns too")

risk_per_trade = 0.5
max_leverage = 3
cooldown = 3

# The range before this bar
ceiling = highest(high, range_len)[1]
floor = lowest(low, range_len)[1]
# Recent travel against usual travel, under 1 when it is calm
calm = atr(12) / atr(100)
plot(ceiling, label="Ceiling")
plot(floor, label="Floor")


def on_bar():
    stop = pct(stop_atr * atr(24))
    if not signal("quiet", calm[1] <= quiet):
        return
    if signal("breaks out", close > ceiling):
        go_long(stop=stop, target=stop * reward, hold=96, score=1 / calm)
    elif shorts and signal("breaks down", close < floor):
        go_short(stop=stop, target=stop * reward, hold=96, score=1 / calm)
`,
  },
  {
    id: "stretch",
    title: "Snap back",
    idea: "Fades a stretched price in a market that is going nowhere.",
    source: `"""Trades back towards the average when price is stretched and there is no trend."""

name = "Snap back"
universe = ["EURUSD", "GBPUSD", "GOLD", "SPY"]
timeframe = "15m"

length = param(60, min=20, max=150, step=5, label="Average length")
stretch = param(2.2, min=1.2, max=3.5, step=0.1, label="Stretch, in deviations")
stop_atr = param(2.5, min=1, max=6, step=0.25, label="Stop, in ATRs")
flat = param(0.02, min=0.005, max=0.1, step=0.005, label="Trend allowed, % a bar")

risk_per_trade = 0.4
max_leverage = 5
cooldown = 4

z = zscore(close, length)
drift = slope(close, length)


def on_bar():
    if position.open:
        # Back at the average: the reason for the trade is gone
        if (position.side > 0 and z > 0) or (position.side < 0 and z < 0):
            go_flat()
        return

    if abs(drift) > flat:
        return
    stop = max(pct(stop_atr * atr(14)), 0.1)
    if z < -stretch:
        go_long(stop=stop, hold=48, score=-z)
    elif z > stretch:
        go_short(stop=stop, hold=48, score=z)
`,
  },
  {
    id: "momentum",
    title: "Strongest wins",
    idea: "Ranks six coins and holds the one with the most momentum.",
    source: `"""Ranks the universe by momentum for its own volatility and holds the strongest."""

name = "Strongest wins"
universe = ["BTC", "ETH", "SOL", "SUI", "LINK", "DOGE"]
timeframe = "4h"

look = param(42, min=12, max=120, step=6, label="Momentum over, in bars")
least = param(1.0, min=0.25, max=3, step=0.25, label="Least strength")
stop_atr = param(2.5, min=1, max=6, step=0.25, label="Stop, in ATRs")

risk_per_trade = 0.5
max_leverage = 2
cooldown = 1


def strength(bars):
    # Percent moved, against what this market usually moves in that time
    usual = pct(atr(bars)) * bars ** 0.5
    return change(close, bars) / usual


def on_bar():
    now = strength(look)
    if position.open:
        if now < 0:
            go_flat()
        return
    if now > least and strength(look // 3) > 0:
        go_long(stop=min(pct(stop_atr * atr(look)), 15), hold=60, score=now)
`,
  },
  {
    id: "cross",
    title: "Trend cross",
    idea: "Follows the trend both ways and turns round when it does.",
    source: `"""Two averages: long when the fast one crosses above the slow one, short when below."""

name = "Trend cross"
universe = ["SOL"]
timeframe = "1h"

fast_len = param(12, min=4, max=40, label="Fast average")
slow_len = param(48, min=20, max=160, step=4, label="Slow average")
stop_pct = param(2, min=0.5, max=6, step=0.25, label="Stop, %")
shorts = param(True, label="Go short too")

risk_per_trade = 0.5
max_leverage = 3
cooldown = 1

fast = ema(close, fast_len)
slow = ema(close, slow_len)
plot(fast, label="Fast")
plot(slow, label="Slow")


def on_bar():
    if crossed_above(fast, slow):
        # In a short, this closes it
        go_long(stop=stop_pct)
    if crossed_below(fast, slow):
        if shorts:
            go_short(stop=stop_pct)
        else:
            go_flat()
`,
  },
  {
    id: "session",
    title: "US open",
    idea: "Trades the first strong move after New York opens.",
    source: `"""Follows a strong first hour after the US open, and is out by the close."""

name = "US open drive"
universe = ["QQQ", "NVDA", "TSLA", "BTC"]
timeframe = "15m"

push = param(1.2, min=0.5, max=3, step=0.1, label="Least move, in ATRs")
stop_atr = param(2, min=1, max=5, step=0.25, label="Stop, in ATRs")
reward = param(2, min=1, max=5, step=0.25, label="Target, in stops")

risk_per_trade = 0.4
max_leverage = 4
cooldown = 8


def on_bar():
    # 14:00 to 15:59 UTC, Monday to Friday
    if weekday > 4 or not 14 <= hour < 16:
        return
    moved = (close - open[3]) / atr(48)
    stop = max(pct(stop_atr * atr(48)), 0.1)
    if moved > push:
        go_long(stop=stop, target=stop * reward, hold=20, score=moved)
    elif moved < -push:
        go_short(stop=stop, target=stop * reward, hold=20, score=-moved)
`,
  },
  {
    id: "momentum-book",
    title: "Momentum with the order book",
    idea: "Follows strong moves: a burst at market, a steady trend at a limit, and only if the order book agrees.",
    source: `"""Trades with strong momentum when the order book agrees. A sudden burst goes in at market; a steady
trend waits at a limit for a small dip. Every trade has a stop, a target and a trailing stop."""

name = "Momentum with the book"
universe = ["BTC", "ETH", "SOL", "HYPE", "ZEC", "SUI"]
timeframe = "1h"

fast_len = param(24, min=8, max=60, step=4, label="Fast trend")
slow_len = param(96, min=40, max=160, step=8, label="Slow trend")
push = param(2.0, min=0.5, max=8, step=0.5, label="Momentum needed, in ATRs")
strength = param(20, min=0, max=40, step=5, label="Trend strength needed")
burst = param(1.5, min=0.8, max=3, step=0.1, label="A burst: this bar, in ATRs")
dip = param(1, min=0, max=2, step=0.1, label="Limit distance, in ATRs")
patience = param(6, min=1, max=24, label="Bars a limit waits")
stop_atr = param(2.5, min=1, max=6, step=0.25, label="Stop, in ATRs")
reward = param(3, min=1, max=6, step=0.5, label="Target, in stops")
lean = param(0, min=0, max=0.5, step=0.05, label="Order-book lean needed")
shorts = param(True, label="Trade falling markets too")

risk_per_trade = 0.5
max_leverage = 3
cooldown = 3

fast = ema(close, fast_len)
slow = ema(close, slow_len)
travel = atr(24)
plot(fast, label="Fast trend")
plot(slow, label="Slow trend")


def on_bar():
    moved = (close - close[24]) / travel
    this_bar = (close - close[1]) / travel
    trending = signal("strong trend", adx(14) > strength)
    up = signal("rising", close > fast and fast > slow and moved > push)
    down = signal("falling", close < fast and fast < slow and moved < -push)

    if position.open:
        # The trend that gave the trade has turned
        if position.side > 0 and fast < slow:
            go_flat()
        if position.side < 0 and fast > slow:
            go_flat()
        return
    if not trending:
        # Takes back a limit order that is still waiting
        go_flat()
        return

    stop = max(0.5, min(15, pct(stop_atr * travel)))
    rushing = signal("burst", abs(this_bar) > burst)
    # 0 is a market order; anything more rests at a limit
    away = 0 if rushing else min(8, pct(dip * travel))
    if up:
        go_long(stop=stop, target=stop * reward, trail=stop, hold=120, limit=away, wait=patience, book=lean, score=moved)
    elif down and shorts:
        go_short(stop=stop, target=min(90, stop * reward), trail=stop, hold=120, limit=away, wait=patience, book=lean, score=-moved)
    else:
        go_flat()
`,
  },
];

/** The language in one read, for agents and the editor's help. Every name in it is tested to exist. */
export const LANGUAGE = `A strategy file (.cg) is Python syntax, read by Cognis and never run as Python. No imports.

At the top:
  name = "..."                      required
  universe = ["SOL", "ETH"]         required, 1 to 6 markets from list_venue_markets
  timeframe = "1h"                  required: 5m, 15m, 1h or 4h
  risk_per_trade = 0.5              percent of the account lost at the stop, 0.05 to 2
  max_leverage = 3                  0.1 to 25
  cooldown = 1                      bars to wait after a trade
  x = param(14, min=2, max=50, step=1, label="RSI length")   a variable you can pass a value for
  on = param(True, label="...")     a switch
  fast = ema(close, 20)             lines can be named here too
  plot(fast, label="Fast")          draws a line to look at; it changes no trade

def on_bar():                       called for each market when its bar closes
  go_long(stop=1.5, target=3, hold=24, score=1)
  go_short(...)                     stop is required. stop and target are percent of price,
                                    hold is bars, the highest score wins between markets
  trail=2                           the stop follows each close at 2%, never back
  size=0.5                          0.1 to 1: a share of risk_per_trade, never more
  limit=0.3, wait=4                 rest an order 0.3% better than this close for 4 bars, instead of a market
                                    order. It fills only if price trades past it. limit=0 is a market order, so
                                    limit=0 if fast else 0.3 chooses. go_flat() cancels it. Paper only
  book=0.1                          on paper and live, open only if the order book leans 0.1 or more towards the
                                    trade (0 to 0.9), with no wall against it and a tight spread. Tests skip it
  max_spread=5, min_depth=50000, max_funding=0.01, min_interest=1000000
                                    on paper and live, open only if the spread is at most 5 bps, that many dollars
                                    wait within 0.25% on the thinner side, the trade pays at most 0.01% funding per
                                    8 hours, and that many dollars of positions are open. Each can only stop a
                                    trade. Tests skip them and say so
  go_flat()                         leave the trade. The other side's order leaves it too
Market orders fill at the next open. One trade is open at a time. The last order on a bar counts.

Prices: open, high, low, close, hl2, hlc3. close[1] is one bar earlier.
Volume: volume (what traded in the bar, in the market's own units), vwap(n): average price weighed by volume,
  money_flow(n): share of the money that traded while price rose, 0 to 100. Bars from before a market was
  listed have no volume. A test starts after them, or is refused if you ask for those dates
The day, from 00:00 UTC, on bars of 5m, 15m or 1h. Each is what it was at that bar's close:
  day_vwap(): average price weighed by volume. day_vwap(-1): one deviation below it. day_sigma(): one
  deviation, in price. day_poc(): the price that traded in the most half hours. day_value_high() and
  day_value_low(): the edges of the 70% of half hours around it
  prev_day(day_poc()): that line, or any other, as the day before ended
  naked_poc(3): the nearest of the last 3 days' day_poc that no bar has touched since. 1 day on 5m bars,
  up to 5 on 15m, up to 24 on 1h. A day with a bar or a volume missing gives none: the file waits
Other markets: market("BTC", ema(close, 50)) is that line, or any other, on BTC's bar that
  closed with this one. Up to 4 markets. With no such bar yet, the file waits and opens nothing
Lines: sma(x, n) ema(x, n) rsi(x, n) stdev(x, n) zscore(x, n) highest(x, n) lowest(x, n)
  rsi weighs its n bars equally. Most charts smooth it, so theirs can read 10 or more away from this one
  change(x, n) percent moved, slope(x, n) percent a bar, atr(n) in price
  macd(x, 12, 26), upper_band(x, 20, 2) and lower_band(x, 20, 2), adx(n) 0 to 100,
  stoch(n) and rank(x, n): where it stands against the last n bars, 0 to 100
  sum(x, n) wma(x, n) median(x, n), quantile(x, n, 90): the value 90% of the last n are at or below
  efficiency(x, n): 100 when it moved in a straight line, 0 when it went nowhere
  since_high(x, n) and since_low(x, n): bars since the highest and lowest of the last n
  corr(a, b, n) -1 to 1, and beta(a, b, n): how much a moves for one of b
Bar shape: pressure(n): where closes land in their bars, 100 at the highs, -100 at the lows. It is worked
  out from prices, not from orders. range_vol(n): percent a bar moves, from how wide bars are
Memory: count(test, n): on how many of the last n bars it held. since(test, n): bars since it held, n if it
  did not. value_when(test, x, n, other): x on the bar it last held, or other. The test is made from
  prices and lines, such as close > trend, and can be named first: dip = heat < 30
Tests: crossed_above(a, b) crossed_below(a, b)
Reasons: signal("dip", heat < 30) is that test with a name. Trades then say which signals
  were true, and inspect_playbook shows the bars they were true on.
Log: note("heat", heat) writes a line in the strategy's log on each bar it is reached. It trades nothing.
Maths: abs min max sqrt log exp sign floor ceil round sin cos tanh, clip(x, least, most),
  + - * / // % **, and pct(amount): a price amount as percent of price
Also: hour and weekday (UTC, Monday is 0), symbol == "SOL",
  position.open, position.side (1 long, -1 short, 0 none), position.bars, position.profit (percent)
Python you can use: if / elif / else, and / or / not, a if b else c, 30 < x < 70,
  for i in range(5), helper functions with def, and x += 1.
Lengths and range() need numbers known before the file runs: plain numbers or param variables.
Nothing is kept between bars: work it out from past bars.`;

/** Starting points for new tokens. The same language, judged token by token. */
export const TOKEN_EXAMPLES: readonly Example[] = [
  {
    id: "new",
    title: "New launches",
    idea: "Buys tokens minutes old once enough people hold and trade them.",
    source: `"""Buys a new token once it has holders, liquidity and more buyers than sellers."""

name = "New launches"
venue = "pumpfun"
launchpads = ["pump.fun"]

# Variables: change them here, or pass new values. Ages are in minutes, amounts in dollars
oldest = param(1440, min=10, max=43200, step=10, label="Oldest, minutes")
least_liquidity = param(10000, min=0, max=250000, step=1000, label="Liquidity, at least")
least_holders = param(150, min=0, max=2500, step=25, label="Holders, at least")
least_move = param(5, min=-20, max=50, label="Up in 5 minutes, at least %")
stop = param(20, min=3, max=90, label="Stop, %")
target = param(50, min=5, max=500, step=5, label="Target, %")
trail = param(15, min=3, max=90, label="Falls from its high, %")

# Money, in SOL
bankroll = 5
per_trade = 0.1
daily_loss = 0.5
total_loss = 1
max_open = 3


def on_token():
    young = signal("young", 5 <= age <= oldest)
    real = signal("real market", liquidity >= least_liquidity and holders >= least_holders and traders_1h >= 50)
    # A maker who holds a lot, or can print more, can end it at any moment
    clean = signal("clean", safe and dev_share <= 5 and top_share <= 30)
    moving = signal("moving", least_move <= change_5m <= 60 and buy_share >= 55)
    if young and real and clean and moving:
        buy(stop=stop, target=target, trail=trail, hold=60, score=volume_5m)
`,
  },
  {
    id: "graduated",
    title: "Just graduated",
    idea: "Waits until a token has left its launchpad's curve for a real pool.",
    source: `"""Buys tokens that have left the bonding curve, and leaves when the buyers do."""

name = "Just graduated"
venue = "pumpfun"
launchpads = ["pump.fun"]

oldest = param(1440, min=10, max=43200, step=10, label="Oldest, minutes")
least_liquidity = param(25000, min=0, max=250000, step=1000, label="Liquidity, at least")
least_holders = param(300, min=0, max=2500, step=25, label="Holders, at least")
turnover = param(5, min=1, max=50, label="Traded in 5 minutes, % of liquidity")
stop = param(18, min=3, max=90, label="Stop, %")
target = param(60, min=5, max=500, step=5, label="Target, %")

bankroll = 5
per_trade = 0.1
daily_loss = 0.5
total_loss = 1
max_open = 3


def on_token():
    if position.open:
        # The reason for the trade is gone
        if position.minutes > 5 and buy_share < 40:
            go_flat()
        return
    out = signal("graduated", graduated and age <= oldest)
    real = signal("real market", liquidity >= least_liquidity and holders >= least_holders and market_cap >= 60000)
    clean = signal("clean", safe and dev_share <= 5 and top_share <= 30)
    busy = signal("busy", pct(volume_5m, liquidity) >= turnover and buy_share >= 55)
    if out and real and clean and busy and change_5m > 0:
        buy(stop=stop, target=target, trail=15, hold=60, score=pct(volume_5m, liquidity))
`,
  },
  {
    id: "week",
    title: "This week",
    idea: "Takes smaller moves in tokens that have lasted a few days.",
    source: `"""Buys tokens that have lasted days when they start to move, with half the size on thin ones."""

name = "This week"
venue = "pumpfun"
launchpads = ["pump.fun"]

oldest = param(10080, min=60, max=43200, step=60, label="Oldest, minutes")
least_liquidity = param(15000, min=0, max=250000, step=1000, label="Liquidity, at least")
least_move = param(3, min=-20, max=50, label="Up in 5 minutes, at least %")
stop = param(15, min=3, max=90, label="Stop, %")
target = param(35, min=5, max=500, step=5, label="Target, %")

bankroll = 5
per_trade = 0.1
daily_loss = 0.5
total_loss = 1
max_open = 3


def on_token():
    lasted = signal("lasted", 720 <= age <= oldest)
    real = signal("real market", liquidity >= least_liquidity and holders >= 150 and volume_1h >= 10000)
    clean = signal("clean", safe and dev_share <= 5 and top_share <= 30)
    moving = signal("moving", change_5m >= least_move and buy_share >= 55)
    if lasted and real and clean and moving:
        deep = liquidity >= 50000
        buy(stop=stop, target=target, trail=12, hold=240, size=1 if deep else 0.5, score=volume_5m)
`,
  },
];

/** What changes for tokens. Everything not named here is as in LANGUAGE. */
export const TOKEN_LANGUAGE = `A file for new Solana tokens is the same language with another vocabulary. It is judged
on what is known about a token now, not on bars, so it cannot be backtested: it proves itself on paper.

At the top:
  name = "..."                      required
  venue = "pumpfun"                 required: this is what makes it a token file
  launchpads = ["pump.fun"]         also letsbonk.fun, raydium-launchlab, met-dbc, bags.fun, moonshot,
                                    jup-studio. Real trades are open on pump.fun alone
  bankroll = 5, per_trade = 0.1     in SOL
  daily_loss = 0.5, total_loss = 1  in SOL: it stops for the day, and for good
  max_open = 3                      1 to 5 tokens at once
  max_trades_per_day, max_losses_in_row, max_round_trip (percent lost by buying and selling back)
  x = param(...)                    variables, as in any file

def on_token():                     called for every token seen, and for each one held
  buy(stop=20, target=50, trail=15, hold=60, size=1, score=volume_5m)
                                    stop is required, 3 to 90 percent. target and trail are percent, hold is
                                    minutes, size is a share of per_trade, the highest score is bought first
  go_flat()                         sell the token held

Facts: age (minutes), price, liquidity, market_cap, volume_1h and volume_5m (dollars), holders, traders_1h,
  change_5m (percent), buy_share, dev_share, top_share (0 to 100), safe, graduated (yes or no)
  A token is skipped when the feed does not say something the file asks.
Maths: abs min max sqrt log, and pct(a, b): a as percent of b
Reasons: signal("clean", safe and dev_share < 5). preview_token_hunt counts the tokens each is true for
Log: note("fresh", age) writes a line in the log. It trades nothing.
Also: position.open, position.profit and position.peak (percent), position.minutes`;
