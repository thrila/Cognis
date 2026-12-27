import { useEffect, useRef, useState, type ReactNode } from "react";
import { PrivyProvider, usePrivy, type PrivyClientConfig } from "@privy-io/react-auth";
import { useSignMessage, useSignTransaction, useWallets } from "@privy-io/react-auth/solana";
import { privy } from "../platform/privy.js";

// Privy itself. Loaded on demand (platform/privy.ts): nothing here may be imported directly.

/** Privy wants the colour as a value, so it is read from the tokens. */
const accent = (): { accentColor?: `#${string}` } => {
  const m = /^#([0-9a-f]{6})$/i.exec(getComputedStyle(document.documentElement).getPropertyValue("--accent").trim());
  return m?.[1] === undefined ? {} : { accentColor: `#${m[1]}` };
};
const config = (): PrivyClientConfig => ({
  loginMethods: ["email", "google", "twitter"],
  appearance: { theme: "dark", ...accent(), logo: "/brand/cognis-mark-light.png", walletChainType: "solana-only", landingHeader: "Sign in to Cognis" },
  embeddedWallets: { ethereum: { createOnLogin: "off" }, solana: { createOnLogin: "users-without-wallets" } },
});
const EVERY_MS = 200;
const TRIES = 100;
const pause = (): Promise<void> => new Promise((r) => setTimeout(r, EVERY_MS));

export default function PrivyHost(props: { appId: string }): ReactNode {
  const [set] = useState(config);
  return (
    <PrivyProvider appId={props.appId} config={set}>
      <Hand />
    </PrivyProvider>
  );
}

function Hand(): null {
  const p = usePrivy();
  const { wallets } = useWallets();
  const signer = useSignTransaction();
  const texter = useSignMessage();
  // Privy's hooks give new functions as its state changes; the door always uses the newest.
  const now = useRef({ p, wallets, signer, texter });
  now.current = { p, wallets, signer, texter };
  const { ready } = p;
  useEffect(() => {
    if (!ready) return;
    privy.ready({
      login: async () => {
        if (!now.current.p.authenticated) {
          now.current.p.login();
          // Closing Privy's window says nothing, so its state is watched. `opened` first: it takes a moment.
          let opened = false;
          for (;;) {
            await pause();
            const s = now.current.p;
            if (s.authenticated) break;
            if (s.isModalOpen) opened = true;
            else if (opened) return null;
          }
        }
        return now.current.p.getAccessToken();
      },
      wallet: async () => {
        // A new person's wallet is made just after they sign in.
        for (let i = 0; i < TRIES && now.current.wallets.length === 0; i += 1) await pause();
        const wallet = now.current.wallets[0];
        if (wallet === undefined) throw new Error("no wallet");
        const own = () => now.current.wallets.find((w) => w.address === wallet.address) ?? wallet;
        return {
          address: wallet.address,
          signTransaction: async (transaction) => (await now.current.signer.signTransaction({ transaction, wallet: own(), chain: "solana:mainnet" })).signedTransaction,
          signMessage: async (message) => (await now.current.texter.signMessage({ message, wallet: own() })).signature,
        };
      },
      logout: () => now.current.p.logout(),
    });
  }, [ready]);
  return null;
}
