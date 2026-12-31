import { useEffect, useRef, useState, type ReactNode } from "react";
import { PrivyProvider, useLoginWithEmail, useLoginWithOAuth, usePrivy, type PrivyClientConfig } from "@privy-io/react-auth";
import { useCreateWallet, useSignMessage, useSignTransaction, useWallets } from "@privy-io/react-auth/solana";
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
  // Mounted before Privy is ready, this ends a sign-in that Google or X has just sent back.
  const outside = useLoginWithOAuth();
  const email = useLoginWithEmail();
  const { createWallet } = useCreateWallet();
  // Privy's hooks give new functions as its state changes; the door always uses the newest.
  const now = useRef({ p, wallets, signer, texter, outside, email, createWallet });
  now.current = { p, wallets, signer, texter, outside, email, createWallet };
  const { ready } = p;
  useEffect(() => {
    if (!ready) return;
    // Privy refuses a second sign-in on top of a first, and the person may be choosing another account.
    const fresh = async (): Promise<void> => {
      if (now.current.p.authenticated) await now.current.p.logout();
    };
    /** Privy's hooks learn of a sign-in a moment after it is done. */
    const signedIn = async (): Promise<string | null> => {
      for (let i = 0; i < TRIES; i += 1) {
        if (now.current.p.authenticated) return now.current.p.getAccessToken();
        if (now.current.outside.state.status === "error") return null;
        await pause();
      }
      return null;
    };
    privy.ready({
      leave: async (provider) => {
        await fresh();
        await now.current.outside.initOAuth({ provider });
      },
      finish: signedIn,
      sendCode: async (address) => {
        await fresh();
        await now.current.email.sendCode({ email: address });
      },
      enterCode: async (code) => {
        await now.current.email.loginWithCode({ code });
        return signedIn();
      },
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
        // Privy makes a new person's wallet only behind its own window, so it is asked for here.
        const has = now.current.p.user?.linkedAccounts.some((a) => a.type === "wallet" && a.chainType === "solana" && a.connectorType === "embedded") ?? false;
        // Made twice at once, the second is refused and the first turns up below.
        if (!has && now.current.wallets.length === 0) await now.current.createWallet().catch(() => undefined);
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
