# Launch checklist

For the person who deploys. Launch is on paper only: no real trade can be placed.
Deploy the evening before, not on the day: price history fills a little each minute, and a paper
trial needs 12 hours.

## Before deploying

- [ ] The Cloudflare account is on **Workers Paid**. The free plan allows 10 ms of CPU a request and
      100,000 database rows written a day. One landscape part used about 290 ms when measured.
- [ ] `npx wrangler secret list` shows none of these:
  - `DEV_SIGNUP`: anyone could make an account without signing in.
  - `PUMP_LIVE`: opens real Pump.fun trades.
  - `SOLANA_RPC_URL`: turns on selling strategies, which is regulated in many countries.
  - `VENUE_KEY_SECRET`: opens real Garuda orders, never yet tried with a real key. If it is already
    there, stop and ask; do not delete or replace it.
- [ ] Optional: `npx wrangler secret put GARUDA_REF_CODE`, or sign-ups earn no commission.
- [ ] Write down the way back:
  - `npx wrangler deployments list` (the version live now)
  - `npx wrangler d1 time-travel info cognis` (the database bookmark)

## Deploy, from an up-to-date `main`

1. `npm ci`
2. `npm run check`
3. `npm run web:build`
4. `npx wrangler d1 migrations list cognis --remote` (expect 0010 to 0014; they only add tables)
5. `npx wrangler d1 migrations apply cognis --remote`
6. `npx wrangler deploy`

## Straight after

- [ ] The front page says "Trade the one that holds up".
- [ ] `/api/v1/venues` opens without signing in, and Garuda and Pump.fun both say `"paper_only": true`.
- [ ] Sign in with GitHub, with Google and with a wallet.
- [ ] Backtest a strategy, open its landscape, start it on paper. Do the same on Pump.fun.
- [ ] A minute later, both paper runs show a time they were last checked.
- [ ] Connect an agent and ask it to list venues.
- [ ] Paste the link into a chat: the preview shows the new picture (chats may keep the old one a while).
- [ ] `npx wrangler tail --status error` stays quiet for ten minutes.

## If it goes wrong

`npx wrangler rollback` puts the old version back. Leave the database as it is: the old version ignores
the new tables. Restoring the bookmark would also erase everything people did since.

## Known limits on the day

- Garuda allows about 30 requests a minute. People looking at the same market share prices; many
  different markets at once can bring "try again in a minute".
- When Garuda is down, paper runs wait and carry on by themselves.
