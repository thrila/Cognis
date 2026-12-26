import { z } from "zod";

// Reads payments off Solana mainnet; it can send nothing (SPEC.md "Leaderboard"). A Solana Pay
// link names a one-off reference address, which the wallet adds to the transfer, so the payment
// can be found again by it.

export const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const TIMEOUT_MS = 10_000;
const LOOK_AT = 10;

export interface Payment {
  signature: string;
  /** micro-USDC that arrived at the payee. */
  received: bigint;
}
export interface PaymentReader {
  /** Finalised, successful transfers that name `reference`, with what `payTo` gained in each. */
  find(reference: string, payTo: string): Promise<Payment[]>;
}

export const payLink = (p: { payTo: string; usdc: string; reference: string; label: string }): string =>
  `solana:${p.payTo}?${new URLSearchParams({ amount: p.usdc, "spl-token": USDC_MINT, reference: p.reference, label: "Cognis", message: p.label }).toString().replaceAll("+", "%20")}`;

const Reply = <T extends z.ZodType>(result: T) => z.object({ result });
const Signatures = Reply(z.array(z.object({ signature: z.string(), err: z.unknown() })));
const Balance = z.object({ mint: z.string(), owner: z.string().optional(), uiTokenAmount: z.object({ amount: z.string().regex(/^\d{1,30}$/) }) });
const Transaction = Reply(
  z
    .object({
      meta: z.object({ err: z.unknown(), preTokenBalances: z.array(Balance).nullish(), postTokenBalances: z.array(Balance).nullish() }).nullable(),
      transaction: z.object({ message: z.object({ accountKeys: z.array(z.object({ pubkey: z.string() })) }) }),
    })
    .nullable(),
);

export type RpcFetch = (url: string, init: { method: string; headers: Record<string, string>; body: string; signal: AbortSignal }) => Promise<{ status: number; json(): Promise<unknown> }>;

export function newPaymentReader(rpcUrl: string, fetchFn: RpcFetch): PaymentReader {
  const rpc = async <T extends z.ZodType>(method: string, params: unknown[], schema: T): Promise<z.output<T>> => {
    const res = await fetchFn(rpcUrl, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }), signal: AbortSignal.timeout(TIMEOUT_MS) });
    const parsed = schema.safeParse(await res.json());
    if (!parsed.success) throw new Error(`Solana's reply to ${method} was not in the expected shape (HTTP ${String(res.status)})`);
    return parsed.data;
  };
  return {
    find: async (reference, payTo) => {
      const seen = await rpc("getSignaturesForAddress", [reference, { limit: LOOK_AT, commitment: "finalized" }], Signatures);
      const out: Payment[] = [];
      for (const s of seen.result) {
        if (s.err !== null && s.err !== undefined) continue;
        const { result } = await rpc("getTransaction", [s.signature, { encoding: "jsonParsed", commitment: "finalized", maxSupportedTransactionVersion: 0 }], Transaction);
        if (result === null || result.meta === null || (result.meta.err !== null && result.meta.err !== undefined)) continue;
        if (!result.transaction.message.accountKeys.some((k) => k.pubkey === reference)) continue;
        const held = (list: z.output<typeof Balance>[] | null | undefined): bigint => (list ?? []).filter((b) => b.mint === USDC_MINT && b.owner === payTo).reduce((sum, b) => sum + BigInt(b.uiTokenAmount.amount), 0n);
        out.push({ signature: s.signature, received: held(result.meta.postTokenBalances) - held(result.meta.preTokenBalances) });
      }
      return out;
    },
  };
}
