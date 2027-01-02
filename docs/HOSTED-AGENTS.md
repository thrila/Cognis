# Hosted agents: design and cost (proposal)

Status: **proposal, nothing here is built.** Written 2 January 2027. Prices were read on the vendors' own pages that day.

Today a person brings their own agent and it works while their app is open. A hosted agent is one Cognis runs for them: it has a
goal, a vault and the market adapters it needs, and it keeps working while they sleep.

## What one is

| Part | What it holds | Who can change it |
| --- | --- | --- |
| Goal | One sentence, a measure, a deadline and a loss that ends it. "Find a pullback strategy on majors that passes validation by Friday, lose no more than $100 on paper" | The person |
| Memory | What it tried, what failed and why, kept per agent | The agent |
| Vault | Its own account with its own limits. Paper first. Real money stays in the person's wallet or at the venue, and the vault holds only a right to trade that runs out | The person funds, limits and revokes it |
| Adapters | How to read and trade one market. It can copy one and change it | The agent, and every change must pass the same checks again |
| Log | Every wake, decision and cost | Nobody |

## Rules it can never break

- It cannot start real trading, raise a limit, or move money out of its vault.
- It never sees a key. Code it writes runs with no internet; our side adds the credential after checking the request.
- A changed adapter is a new version. It starts read only, then paper, then asks the person.
- It stops by itself at its loss, its deadline or its monthly budget, whichever comes first.
- A goal never counts as permission. "Make 20%" does not loosen a limit.

## Where it runs

Most of an agent's life is waiting. The rest is asking a model what to do and calling Cognis tools, which needs no sandbox. Only code the
agent wrote itself, such as a changed adapter, needs one. So there are three layers, and each is used only when it is needed.

| Layer | Used for | Price read | One agent a month |
| --- | --- | --- | --- |
| 1. Durable Object | Waking, memory, calling tools | $12.50 per million GB-s, after 400,000 included | $0.14 |
| 2. Dynamic Worker | A changed adapter in JavaScript | $0.002 a day for each version used | $0.06 |
| 3. Cloudflare Container | Heavier code, such as Python research | $0.00002 a vCPU-s, $0.0000025 a GiB-s | up to $0.67 |

Worked out for an agent awake 30 seconds every 15 minutes: 24 hours of work a month. Layer 3 is the whole 24 hours on the "basic" size;
in practice it would run for minutes. 1,000 agents on layer 1 come to about $133 a month.

**Why Cloudflare.** Cognis already runs there, so there is no new vendor, no new bill and no new place for keys. Each container is a
small virtual machine with its own kernel. It starts with no internet, and our code decides what may leave. It is not the lowest price on
the table: Fly.io works out at $0.37 for the same hours. The 30 cents buys all of the above.

| Same 24 hours of work | One agent | 1,000 agents | Notes |
| --- | --- | --- | --- |
| Fly.io Machines | $0.37 | $373 | Cheapest. Its network limits were not checked |
| Northflank | $0.60 | $600 | |
| **Cloudflare Containers** | **$0.67** | **$672** | Same account as today, $5 plan |
| Blaxel | $1.19 | $1,194 | Includes a 1 GB snapshot |
| E2B | $1.60 | $1,598 | Memory price from a third party |
| Modal | $2.28 | $2,279 | If always active |
| Vercel Sandbox | $4.09 | $4,092 | If always active, 2 GB |

**The open-source way out** is E2B's own runtime (Apache 2.0, Firecracker virtual machines). It needs our own servers and someone to run
them, so it is the plan if the bill or a policy forces a move, not the start. Daytona's open repository was archived on 30 December 2026.

## The model costs more than the machine

An estimate, at 10,000 tokens in and 500 out each wake, with no caching:

| Wakes | Claude Haiku 5.5 | Claude Sonnet 5.6 |
| --- | --- | --- |
| Every hour | $0.90 a month | $18 a month |
| Every 15 minutes | $3.60 a month | $72 a month |

So the saving is in waking less, not in a cheaper sandbox. An agent should wake when a bar closes, an alert fires or a trade ends, use a
small model to decide whether anything changed, and call a larger one only when it did. People could also bring their own model key.

## Order of work

1. **Goal and budget, on paper.** Layer 1 only. One agent for each person, woken by bar closes and alerts. Gate: 20 people keep one running for two weeks.
2. **Its own paper vault.** A separate balance and limits for each agent, several agents side by side. Gate: no agent ever passes a limit, tested by trying to.
3. **Adapters it can change.** Layer 2, read only, run against fixed checks. Gate: a broken or hostile adapter cannot read a key, reach another host or fill an order.
4. **Real vault.** After an outside security review, one venue, small size, with a right to trade that runs out.

## To decide

- Who pays for the model: us inside a plan, or the person's own key. Until then, an agent should have a hard monthly budget.
- The first venue for a real vault.
- Legal advice on running an agent that trades for someone, before step 4. Discretion over another person's money is regulated in most places.

## Sources

[Durable Objects](https://developers.cloudflare.com/durable-objects/platform/pricing/) ·
[Dynamic Workers](https://developers.cloudflare.com/dynamic-workers/pricing/) ·
[Containers](https://developers.cloudflare.com/containers/pricing/) ·
[Container isolation](https://developers.cloudflare.com/containers/platform-details/architecture/) ·
[Sandbox security](https://developers.cloudflare.com/sandbox/concepts/security/) ·
[Claude prices](https://platform.claude.com/docs/en/about-claude/pricing) ·
[Fly.io](https://fly.io/docs/about/pricing/) · [Northflank](https://northflank.com/pricing) · [Blaxel](https://blaxel.ai/pricing) ·
[E2B](https://e2b.dev/pricing) · [Modal](https://modal.com/pricing) · [Vercel](https://vercel.com/docs/sandbox/pricing) ·
[E2B runtime](https://github.com/e2b-dev/runtime)
