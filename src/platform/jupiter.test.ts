import fc from "fast-check";
import { describe, expect, it, vi } from "vitest";
import { signing, SWAP } from "../../test/fake-jupiter.js";
import { FeedError, newChainReader, newJupiter, NoRoute, signedSwap, SOL_MINT, swapProblem, type SwapFetch } from "./jupiter.js";

const TX = SWAP;
const WALLET = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";
const bytes = (): Uint8Array => Uint8Array.from(atob(TX), (c) => c.charCodeAt(0));
const pack = (b: Uint8Array): string => btoa(String.fromCharCode(...b));
const answer = (status: number, body: unknown): SwapFetch => () => Promise.resolve({ status, json: () => Promise.resolve(body) });

describe("MN-PF-2: what a wallet is asked to sign", () => {
  it("accepts a real swap for that wallet, and for no other", () => {
    expect(swapProblem(TX, WALLET)).toBeNull();
    expect(swapProblem(TX, SOL_MINT)).toBe("someone else would pay for it");
  });
  it("refuses a second signer, a signature already there, and an old format", () => {
    const change = (i: number, v: number): string => {
      const b = bytes();
      b[i] = v;
      return pack(b);
    };
    expect(swapProblem(change(0, 2), WALLET)).toBe("it needs more than one signature");
    expect(swapProblem(change(66, 2), WALLET)).toBe("it needs more than one signature");
    expect(swapProblem(change(5, 1), WALLET)).toBe("it is already signed");
    expect(swapProblem(change(65, 0), WALLET)).toBe("it is not a version 0 transaction");
    expect(swapProblem("***", WALLET)).toBe("it is not base64");
    expect(swapProblem("", WALLET)).toBe("it ends too early");
  });
  // Invariant: no change to any program's address passes. Keys start after 1 + 64 + 4 + 1 bytes.
  it("refuses any program that is not on the list", () => {
    const keys = bytes()[69] ?? 0;
    const at = (key: number): string => {
      const b = bytes();
      b[70 + key * 32 + 7] = (b[70 + key * 32 + 7] ?? 0) ^ 1;
      return pack(b);
    };
    const refused = Array.from({ length: keys }, (_, k) => swapProblem(at(k), WALLET)).filter((r) => r?.startsWith("it calls ") === true);
    // Compute budget, the system, token and associated-token programs, and Jupiter itself.
    expect(refused.length).toBeGreaterThanOrEqual(4);
  });
  it("never accepts a cut-off transaction, whatever its length", () => {
    const b = bytes();
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 70 + (b[69] ?? 0) * 32 + 40 }), (n) => {
        expect(swapProblem(pack(b.slice(0, n)), WALLET)).not.toBeNull();
      }),
    );
  });
  it("hands over nothing when the service sends something else", async () => {
    const j = newJupiter(answer(200, { swapTransaction: TX }), null, () => true);
    expect(await j.swap({ out: 1n, raw: {} }, WALLET)).toBe(TX);
    await expect(j.swap({ out: 1n, raw: {} }, SOL_MINT)).rejects.toThrow("someone else would pay");
  });
});

describe("the feed", () => {
  const listed = { id: "Hg5Ja55T5wESq4vyFoiVCMeHXtGyVA69X2UHq8hgpump", symbol: "baton", launchpad: "pump.fun", graduatedPool: "x", usdPrice: 0.0037, mcap: 1, liquidity: 2, holderCount: 3, firstPool: { createdAt: "2026-12-26T06:55:30Z" }, stats5m: { priceChange: -1.8, buyVolume: 10, sellVolume: 20, numBuys: 1, numSells: 3 }, stats1h: { numTraders: 21, buyVolume: 5, sellVolume: 6 }, audit: { mintAuthorityDisabled: true, freezeAuthorityDisabled: true, devBalancePercentage: 0 } };
  it("keeps pump.fun tokens it can read, and drops the rest", async () => {
    const j = newJupiter(answer(200, [listed, { ...listed, launchpad: "other" }, { ...listed, launchpad: undefined }, { id: 5 }, { ...listed, usdPrice: undefined }]), null, () => true);
    expect(await j.list("recent")).toEqual([{ mint: listed.id, launchpad: "pump.fun", symbol: "baton", icon: null, createdAt: Date.UTC(2026, 11, 26, 6, 55, 30), graduated: true, usd: 0.0037, liquidity: 2, mcap: 1, holders: 3, traders1h: 21, volume1h: 11, volume5m: 30, change5m: -1.8, buyShare5m: 25, devPct: 0, topPct: null, safeRights: true }]);
    expect(await j.tokens(["other"])).toEqual([]);
  });
  it("says when rights are not known to be given up", async () => {
    const j = newJupiter(answer(200, [{ ...listed, audit: { mintAuthorityDisabled: true } }, { ...listed, audit: undefined }]), null, () => true);
    expect((await j.list("recent")).map((t) => t.safeRights)).toEqual([false, false]);
  });
  it("tells no route from no answer, and checks the quote is the one asked for", async () => {
    const q = (status: number, body: unknown) => newJupiter(answer(status, body), null, () => true).quote(SOL_MINT, "m", 5n, 300);
    await expect(q(400, { errorCode: "COULD_NOT_FIND_ANY_ROUTE" })).rejects.toThrow(NoRoute);
    await expect(q(400, { errorCode: "TOKEN_NOT_TRADABLE" })).rejects.toThrow(NoRoute);
    await expect(q(400, { errorCode: "INVALID" })).rejects.toThrow(FeedError);
    await expect(q(429, {})).rejects.toThrow(FeedError);
    const good = { inputMint: SOL_MINT, outputMint: "m", inAmount: "5", outAmount: "9" };
    expect((await q(200, good)).out).toBe(9n);
    await expect(q(200, { ...good, inAmount: "6" })).rejects.toThrow("something else");
    await expect(q(200, { ...good, outputMint: "n" })).rejects.toThrow("something else");
  });
  it("asks nothing once its budget is spent", async () => {
    const f = vi.fn(answer(200, []));
    await expect(newJupiter(f, null, () => false).list("recent")).rejects.toThrow("limit");
    expect(f).not.toHaveBeenCalled();
  });
});

describe("the chain", () => {
  const tx = (over: object = {}, first = WALLET) => ({ result: { blockTime: 100, meta: { err: null, preBalances: [1_000, 5], postBalances: [400, 5], preTokenBalances: [], postTokenBalances: [{ mint: "m", owner: WALLET, uiTokenAmount: { amount: "70" } }, { mint: "m", owner: "x", uiTokenAmount: { amount: "9" } }, { mint: "n", owner: WALLET, uiTokenAmount: { amount: "8" } }], ...over }, transaction: { message: { accountKeys: [{ pubkey: first }, { pubkey: "x" }] } } } });
  const read = (body: unknown) => newChainReader("https://rpc.test", answer(200, body)).moved("s", WALLET, "m");
  it("counts only this wallet and this token", async () => {
    expect(await read(tx())).toEqual({ failed: false, at: 100_000, lamports: -600n, tokens: 70n });
    expect(await read(tx({ err: { x: 1 } }))).toMatchObject({ failed: true });
    expect(await read(tx({}, "someone"))).toMatchObject({ failed: true });
    expect(await read({ result: null })).toBeNull();
    await expect(read({ error: 1 })).rejects.toThrow(FeedError);
  });
});

describe("MN-PV-5: a signed trade", () => {
  it("is taken from its own wallet only, unchanged, and still only a swap", async () => {
    const [mine, other] = [await signing(), await signing()];
    const good = await mine.sign();
    const r = await signedSwap(good, mine.wallet);
    expect(r).toMatchObject({ ok: true });
    expect(r.ok && r.signature.length).toBeGreaterThan(80);
    expect(await signedSwap(good, other.wallet)).toEqual({ ok: false, problem: "someone else would pay for it" });
    expect(await signedSwap(TX, WALLET)).toEqual({ ok: false, problem: "its wallet did not sign it" });
    expect(await signedSwap("***", mine.wallet)).toEqual({ ok: false, problem: "it is not base64" });
  });
  // Invariant: one flipped bit anywhere and it is not passed on.
  it("is refused after any change", async () => {
    const mine = await signing();
    const size = atob(await mine.sign()).length;
    await fc.assert(
      fc.asyncProperty(fc.nat({ max: size - 1 }), fc.integer({ min: 0, max: 7 }), async (at, bit) => {
        const touched = await mine.sign((b) => void (b[at] = (b[at] ?? 0) ^ (1 << bit)));
        expect((await signedSwap(touched, mine.wallet)).ok).toBe(false);
      }),
      { numRuns: 400 },
    );
  });
  it("is passed on once Solana takes it, and is known when it does not", async () => {
    const say = (body: unknown) => newChainReader("https://rpc.test", answer(200, body)).relay("tx");
    expect(await say({ result: "sig" })).toBe(true);
    expect(await say({ error: { code: -32002, message: "This transaction has already been processed" } })).toBe(true);
    expect(await say({ error: { code: -32002, message: "Blockhash not found" } })).toBe(false);
    await expect(say({ error: { code: -32005, message: "Node is behind" } })).rejects.toThrow(FeedError);
    await expect(say({})).rejects.toThrow(FeedError);
    let sent: unknown;
    await newChainReader("https://rpc.test", (_u, init) => ((sent = JSON.parse(init.body ?? "")), Promise.resolve({ status: 200, json: () => Promise.resolve({ result: "s" }) }))).relay("tx");
    expect(sent).toMatchObject({ method: "sendTransaction", params: ["tx", { encoding: "base64" }] });
  });
});
