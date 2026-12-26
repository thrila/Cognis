import { describe, expect, it } from "vitest";
import { standardWallet } from "./wallet";

const sig = new Uint8Array(64).fill(7);
/** A wallet whose methods need their own `this`, as a class instance's would. */
class Feature {
  readonly #secret = "abc";
  asked: unknown = null;
  connect = undefined;
  signMessage(input: unknown): Promise<unknown> {
    this.asked = [this.#secret, input];
    return Promise.resolve([{ signature: sig }]);
  }
}
class Connector {
  readonly #accounts = [{ address: "Addr1", own: true }];
  connect(): Promise<unknown> {
    return Promise.resolve({ accounts: this.#accounts });
  }
}
const make = (over: object = {}) => {
  const signer = new Feature();
  return { signer, wallet: { name: "Test", icon: "data:image/png;base64,AA", chains: ["solana:mainnet"], features: { "standard:connect": new Connector(), "solana:signMessage": signer }, ...over } };
};

describe("wallets found by the Wallet Standard", () => {
  it("connects and signs with the wallet's own objects", async () => {
    const { signer, wallet } = make();
    const open = await standardWallet(wallet)?.open();
    expect(open?.address).toBe("Addr1");
    const message = new Uint8Array([1, 2]);
    expect(await open?.sign(message)).toBe(sig);
    expect(signer.asked).toEqual(["abc", { account: { address: "Addr1", own: true }, message }]);
  });
  it("sends a prepared transaction only through a wallet that can, for the same account", async () => {
    const plain = await standardWallet(make().wallet)?.open();
    expect(plain?.send).toBeNull();
    const asked: unknown[] = [];
    const sender = { secret: 1, signAndSendTransaction(this: { secret: number }, input: unknown) { asked.push(this.secret, input); return Promise.resolve([{ signature: sig }]); } };
    const { signer } = make();
    const able = make({ features: { "standard:connect": new Connector(), "solana:signMessage": signer, "solana:signAndSendTransaction": sender } });
    const open = await standardWallet(able.wallet)?.open();
    const transaction = new Uint8Array([9]);
    expect(await open?.send?.(transaction)).toBe(sig);
    expect(asked).toEqual([1, { account: { address: "Addr1", own: true }, transaction, chain: "solana:mainnet" }]);
  });
  it("leaves out other chains and wallets that cannot sign a message", () => {
    expect(standardWallet(make({ chains: ["eip155:1"] }).wallet)).toBeNull();
    expect(standardWallet(make({ features: {} }).wallet)).toBeNull();
    expect(standardWallet(null)).toBeNull();
  });
  it("drops an icon that would be fetched or is not a picture", () => {
    for (const icon of ["https://evil.test/a.png", "javascript:alert(1)", "data:text/html,x"]) expect(standardWallet(make({ icon }).wallet)?.icon).toBeNull();
    expect(standardWallet(make().wallet)?.icon).toBe("data:image/png;base64,AA");
  });
});
