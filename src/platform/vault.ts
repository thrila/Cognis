import { Buffer } from "node:buffer";

// Seals venue keys (MN-EX-5): AES-256-GCM with a fresh nonce, bound to its owner and connection
// through the additional data, so a sealed key copied onto another row does not open.

export interface Vault {
  seal(plain: string, boundTo: string): Promise<string>;
  /** Null when the text was not sealed by this key for this row, or was changed. */
  open(sealed: string, boundTo: string): Promise<string | null>;
}

const NONCE_BYTES = 12;

/** `secretHex`: 32 random bytes as hex. Null when it is anything else. */
export async function newVault(secretHex: string): Promise<Vault | null> {
  if (!/^[0-9a-f]{64}$/i.test(secretHex)) return null;
  const key = await crypto.subtle.importKey("raw", Buffer.from(secretHex, "hex"), "AES-GCM", false, ["encrypt", "decrypt"]);
  const bound = (to: string) => new TextEncoder().encode(`cognis:venue-key:${to}`);
  return {
    seal: async (plain, boundTo) => {
      const iv = crypto.getRandomValues(new Uint8Array(NONCE_BYTES));
      const sealed = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: bound(boundTo) }, key, new TextEncoder().encode(plain));
      return `v1.${Buffer.from(iv).toString("base64url")}.${Buffer.from(sealed).toString("base64url")}`;
    },
    open: async (sealed, boundTo) => {
      const m = /^v1\.([\w-]{16})\.([\w-]+)$/.exec(sealed);
      const [iv, text] = [m?.[1], m?.[2]];
      if (iv === undefined || text === undefined) return null;
      try {
        const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: Buffer.from(iv, "base64url"), additionalData: bound(boundTo) }, key, Buffer.from(text, "base64url"));
        return new TextDecoder().decode(plain);
      } catch {
        return null;
      }
    },
  };
}
