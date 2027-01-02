import { type ShareCard, shareSvg } from "../core/share-card.js";
import type { Result } from "../model/errors.js";
import { Handle } from "../model/profile.js";
import type { Asset, Price } from "../platform/phoenix.js";
import type { PublicProfile } from "./people.js";

// What a shared link's picture says (SPEC.md "Shared links"). Only pages anyone can open have one, and it is made from
// what those pages show signed out (MN-SH-1). Every other address gets the site's general picture.

export interface Entry {
  readonly title: string;
  readonly symbol: string;
  readonly test: { readonly trades: number };
  readonly score: number;
}
export interface ShareDeps {
  readonly person: (handle: string) => Promise<Result<PublicProfile>>;
  readonly face: (handle: string) => Promise<Uint8Array | null>;
  readonly board: () => Promise<readonly Entry[]>;
  readonly markets: () => Promise<readonly Pick<Asset, "symbol" | "name">[]>;
  readonly prices: () => Promise<ReadonlyMap<string, Pick<Price, "usd" | "change24hPct">>>;
  /** Closing prices, oldest first. */
  readonly closes: (symbol: string) => Promise<readonly number[]>;
}
export interface Share {
  readonly svg: string;
  /** Seconds a copy may be kept; 0 for never. */
  readonly keep: number;
}

const DAY = 86_400;
const BARE = { figure: null, line: [], rows: [], picture: null } as const;
const PAGES: Readonly<Record<string, readonly [over: string, title: string, note: string]>> = {
  venues: ["Venues", "Where you can trade", "Each venue's rules, and the tighter limits we hold you to."],
  tapes: ["Tapes", "Replay the worst days", "Real market days, tick by tick, to test a strategy on."],
  docs: ["Docs", "How Cognis works", "Set up your agent, write a strategy, prove it, run it on live prices."],
  paper: ["Lite paper", "Only proven strategies trade", "Six guarantees, and why they hold."],
  roadmap: ["Roadmap", "What we build next", "What is live now, and what comes after."],
};

const count = (n: number, one: string): string => `${String(n)} ${one}${n === 1 ? "" : "s"}`;
/** Letters our fonts can draw. A name with any other is shown by its handle, not as empty boxes. */
const drawable = (name: string): boolean => /^[ -~\u00a0-\u017f\u0410-\u044f\u0401\u0451’–—]+$/.test(name) && name.trim() !== "";

function dollars(v: number): string {
  const size = Math.abs(v);
  const digits = size >= 1 || size === 0 ? 2 : Math.min(10, 3 - Math.floor(Math.log10(size)));
  return `$${size.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: digits })}`;
}

const base64 = (bytes: Uint8Array): string => {
  let text = "";
  for (const b of bytes) text += String.fromCharCode(b);
  return btoa(text);
};

export class ShareService {
  constructor(
    private readonly d: ShareDeps,
    private readonly wordmark: string,
  ) {}

  /** The picture for the page at `path` ("/u/ada"), or null for the general one. */
  async of(path: string): Promise<Share | null> {
    const [first, second, third, ...rest] = path.replace(/^\//, "").split("/");
    if (first === undefined || rest.length > 0) return null;
    const made = (card: ShareCard, keep: number): Share => ({ svg: shareSvg(card, this.wordmark), keep });
    if (first === "u" && second !== undefined && third === undefined) {
      const card = await this.profile(second);
      // Never kept, so going private counts from the next request (MN-PR-1).
      return card === null ? null : made(card, 0);
    }
    if (first === "app" && second === "markets" && third !== undefined) {
      const card = await this.market(third);
      return card === null ? null : made(card, 300);
    }
    if (second !== undefined) return null;
    if (first === "leaderboard") return made(await this.leaders(), 300);
    const page = Object.hasOwn(PAGES, first) ? PAGES[first] : undefined;
    return page === undefined ? null : made({ ...BARE, over: page[0], title: page[1], note: page[2] }, DAY);
  }

  private async profile(asked: string): Promise<ShareCard | null> {
    const handle = Handle.safeParse(asked);
    if (!handle.success) return null;
    const [found, face] = await Promise.all([this.d.person(handle.data), this.d.face(handle.data)]);
    if (!found.ok) return null;
    const p = found.value;
    const base = { rows: [], picture: face === null ? null : base64(face), title: drawable(p.display_name) ? p.display_name : `@${p.handle}`, over: `@${p.handle}` };
    const solana = p.usd.count === 0 && p.sol.count > 0;
    const book = solana ? p.sol : p.usd;
    if (book.count === 0) return { ...base, figure: null, line: [], note: drawable(p.bio) ? p.bio : "Testing strategies on paper on Cognis." };
    const pnl = Number(book.pnl);
    const size = solana ? `${Math.abs(pnl).toLocaleString("en-US", { maximumFractionDigits: 4 })} SOL` : dollars(pnl);
    return {
      ...base,
      figure: { text: `${pnl < 0 ? "−" : "+"}${size}`, change: "on paper", down: pnl < 0 },
      line: book.curve.map(([, v]) => Number(v)),
      note: `Simulated. ${count(book.count, "run")}, ${String(book.running)} running now.`,
    };
  }

  private async market(asked: string): Promise<ShareCard | null> {
    const market = (await this.d.markets()).find((m) => m.symbol.toLowerCase() === asked.toLowerCase());
    if (market === undefined) return null;
    // A picture without its line is better than none.
    const [prices, closes] = await Promise.all([this.d.prices(), this.d.closes(market.symbol).catch(() => [])]);
    const now = prices.get(market.symbol);
    const base = { rows: [], picture: null, over: market.symbol, title: market.name };
    if (now === undefined) return { ...base, figure: null, line: [], note: "Prices, funding and depth on Cognis." };
    const change = now.change24hPct;
    return {
      ...base,
      figure: { text: dollars(now.usd), change: change === null ? null : `${change < 0 ? "↓" : "↑"} ${Math.abs(change).toFixed(2)}% today`, down: change !== null && change < 0 },
      line: closes,
      note: closes.length > 1 ? "The last seven days, by the hour." : "Price when this picture was made.",
    };
  }

  private async leaders(): Promise<ShareCard> {
    const top = (await this.d.board()).slice(0, 3);
    if (top.length === 0) return { ...BARE, over: "Leaderboard", title: "The first place is open", note: "Strategies ranked on tests they had never seen." };
    return { ...BARE, over: "Leaderboard, simulated", title: "Strategies that held up", note: "", rows: top.map((e, i) => ({ left: `${String(i + 1)}  ${drawable(e.title) ? `${e.title} · ${e.symbol}` : e.symbol}`, right: `Score ${e.score.toFixed(2)}` })) };
  }
}
