# Launch checklist

For the person who deploys. As it stands no real trade can be placed. The owner asked on 2026-12-27 for
real Pump.fun trades through Privy: "Real Pump.fun trades" below turns them on.
Deploy the evening before, not on the day: price history fills a little each minute, and a paper
trial needs 12 hours.

## Before deploying

- [ ] The Cloudflare account is on **Workers Paid**. The free plan allows 10 ms of CPU a request and
      100,000 database rows written a day. One landscape part used about 290 ms when measured.
- [ ] `npx wrangler secret list` shows none of these:
  - `DEV_SIGNUP`: anyone could make an account without signing in.
  - `PUMP_LIVE`: opens real Pump.fun trades. Set it only as "Real Pump.fun trades" says.
  - `SELL_STRATEGIES`: lets authors sell strategies, which is regulated in many countries.
  - `VENUE_KEY_SECRET`: opens real Garuda orders, never yet tried with a real key. If it is already
    there, stop and ask; do not delete or replace it.
- [x] In Privy's dashboard, app "cognis", Basics, Domains and clients, `https://cognis.thrila.dev` is an
      allowed origin (added 2026-12-29). Without it Privy's window opens and every sign-in fails.
- [x] The same for `https://cognislabs.xyz`, the main address since 2026-12-31.
- [ ] Return addresses at the new address, or the buttons fail there:
      Google `https://cognislabs.xyz/api/v1/auth/oauth/google/callback`, GitHub `https://cognislabs.xyz/api/v1/auth/oauth/github/callback`.
- [ ] Garuda referral (not a launch gate): there is no affiliate link yet (2026-12-29);
      launch on paper with the plain `https://garuda.markets` link. The owner reports Garuda
      Markets will later give Cognis a 40% affiliate link. When it arrives, receive the exact
      link/code and written terms (what the 40% applies to, attribution window, payout
      schedule and promotion rules). If it is a `?ref=CODE` link, set
      `npx wrangler secret put GARUDA_REF_CODE`; if the link format differs, update the code,
      SPEC and tests first. Confirm the disclosure wording ("Cognis earns a commission...")
      against the program terms; never show 40% as a customer discount. Without the secret,
      sign-ups use the plain Garuda link and earn no commission.
- [ ] Write down the way back:
  - `npx wrangler deployments list` (the version live now)
  - `npx wrangler d1 time-travel info cognis` (the database bookmark)

## Deploy, from an up-to-date `main`

1. `npm ci`
2. `npm run check`
3. `npm run web:build`
4. `npx wrangler d1 migrations list cognis --remote`: on the 2026-12-28 live database expect
   `0015_privy.sql` through `0020_alerts_push.sql`; on an older database apply every pending file
   through `0020_alerts_push.sql`. `0015_privy.sql` rebuilds the small `identities` table with the
   same rows and adds `privy` as a provider; `0016_assets.sql`, `0017_strategy_log.sql` and
   `0018_profiles.sql` add tables; `0019_public_profiles.sql` adds the handle, bio, visibility
   and picture; `0020_alerts_push.sql` adds market alerts and push devices. Every existing profile stays private. `test/migrations.test.ts` upgrades a populated 0014 database
   through 0020 in the normal test run.
5. `npx wrangler d1 migrations apply cognis --remote`
   For push notifications, make a key pair once with `node scripts/push-keys.mjs` and set `VAPID_PUBLIC_KEY`
   and `VAPID_PRIVATE_KEY` with `npx wrangler secret put`. Without them the rest works and push says it is not set up.
6. `npx wrangler deploy`
7. `npx wrangler d1 migrations list cognis --remote` again and confirm nothing is pending.

## Straight after

- [ ] On a phone: install Cognis from `/app/alerts`, turn on notifications there, and set an alert that is
      about to come up. It reaches the phone, and opens the inbox.
- [ ] Telegram: "Connect" on `/app/alerts`, tab "Where it goes", gives a code the bot accepts.
- [ ] The front page says "Break it before the market does".
- [ ] `/api/v1/venues` opens without signing in, and Garuda and Pump.fun both say `"paper_only": true`.
- [ ] `/api/v1/guide` includes the "Profile and portfolio" section.
- [ ] If `GARUDA_REF_CODE` is configured: `/api/v1/venues` and `/api/v1/programs` show the
      Garuda referral URL with `"affiliate": true` and the disclosure text, and `/venues` uses
      `rel="sponsored"` on the link. Until the link exists, `"affiliate": false` and the plain
      `https://garuda.markets` link are expected.
- [ ] Sign in with GitHub, with Google, with a wallet, and with an email through Privy.
- [ ] Open `/app/portfolio`, save a profile (display name, time zone, risk posture, default
      program), reload and confirm it persisted. A new account shows zero portfolio totals and
      no error; an account with a paper strategy shows its deployment in the USDC section and
      its hunt in the SOL section.
- [ ] Add a picture and a handle, make the profile public and open `/u/<handle>` signed out. Turn it
      private and reload: the page says there is no public profile.
- [ ] Backtest a strategy, open its landscape, start it on paper. Do the same on Pump.fun.
- [ ] A minute later, both paper runs show a time they were last checked.
- [ ] Connect an agent and ask it to list venues, read the profile and read the portfolio.
- [ ] Paste the link into a chat: the preview shows the new picture (chats may keep the old one a while).
- [ ] `npx wrangler tail --status error` stays quiet for ten minutes.

## Taking a public profile down

There is no moderation screen. To hide a profile, or delete its picture, run one of these with the handle:

- `npx wrangler d1 execute cognis --remote --command "UPDATE profiles SET visibility = 'private' WHERE handle = '<handle>'"`
- `npx wrangler d1 execute cognis --remote --command "DELETE FROM profile_pictures WHERE user_id = (SELECT user_id FROM profiles WHERE handle = '<handle>')"`

The owner of the profile can make it public again; the first command does not lock it.

## Real Pump.fun trades

Never yet done with real money. Do it after the checks above, with a wallet holding a small amount.

1. `npx wrangler secret put SOLANA_RPC_URL` (a paid Solana mainnet endpoint; the public one refuses browsers and bursts)
2. `npx wrangler secret put PUMP_LIVE` with `1`
3. A trial has to pass first: twelve hours, ten closed trades and a profit. Then take it live with the Privy wallet,
   0.01 SOL a trade, and sign one buy and one sell. Compare what Cognis booked with the transaction on Solscan.
4. To turn it off: `npx wrangler secret delete PUMP_LIVE`. Open positions then have to be sold in the wallet.

Every trade is signed by its owner. Cognis cannot sell for someone who is away, so a stop waits for them.

## If it goes wrong

`npx wrangler rollback` puts the old version back. Leave the database as it is: the old version ignores
the new tables. Restoring the bookmark would also erase everything people did since.

## Known limits on the day

- Garuda allows about 30 requests a minute. People looking at the same market share prices; many
  different markets at once can bring "try again in a minute".
- When Garuda is down, paper runs wait and carry on by themselves.
