# The strategy language

The same text `get_playbook_schema` gives. If the two differ, that one is right.

```text
A strategy file (.cg) is Python syntax, read by Cognis and never run as Python. No imports.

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
Nothing is kept between bars: work it out from past bars.
```
