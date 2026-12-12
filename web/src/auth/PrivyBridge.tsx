import { PrivyProvider, useLogout, usePrivy } from '@privy-io/react-auth';
import { toSolanaWalletConnectors, useCreateWallet, useSignMessage, useWallets } from '@privy-io/react-auth/solana';
import { useCallback, useEffect, useMemo, useRef } from 'react';
import type { ActionState, AuthSnapshot, Identity, PrivyActions } from '@/auth/context';
import { apiRequest } from '@/lib/api';
import { base58Encode } from '@/lib/base58';
import { env } from '@/lib/env';
import { ChallengeSchema, SiwsKeySchema } from '@/lib/schemas';

interface PrivyHostProps {
  readonly loginSignal: number;
  readonly onSnapshot: (snapshot: AuthSnapshot) => void;
  readonly onActions: (actions: PrivyActions | null) => void;
  readonly onApiKey: (key: string) => void;
}

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : 'The request was not completed.');

/**
 * Lives beside the public app, never above it. It reports state upward and exposes only the
 * three actions that need Privy hooks.
 */
function PrivyHost({ loginSignal, onSnapshot, onActions, onApiKey }: PrivyHostProps) {
  const { ready, authenticated, user, login } = usePrivy();
  const { logout } = useLogout();
  const { ready: walletsReady, wallets } = useWallets();
  const signer = useSignMessage();
  const creator = useCreateWallet();

  const wallet = wallets[0];
  const walletAddress = wallet?.address ?? null;
  const email = user?.email?.address ?? null;
  const twitter = user?.twitter?.username ?? null;

  const identity = useMemo<Identity | null>(() => {
    if (email !== null) return { label: email, detail: 'Email account', kind: 'email' };
    if (twitter !== null) return { label: `@${twitter}`, detail: 'X account', kind: 'x' };
    if (walletAddress !== null) return { label: `${walletAddress.slice(0, 4)}…${walletAddress.slice(-4)}`, detail: 'Solana wallet', kind: 'wallet' };
    return authenticated ? { label: 'Signed in', detail: 'Privy account', kind: 'account' } : null;
  }, [authenticated, email, twitter, walletAddress]);

  const snapshot = useMemo<AuthSnapshot>(
    () => ({ ready, authenticated, identity, hasWallet: wallet !== undefined }),
    [authenticated, identity, ready, wallet, walletAddress],
  );

  useEffect(() => {
    onSnapshot(snapshot);
  }, [onSnapshot, snapshot]);

  const mintKey = useCallback(async (): Promise<ActionState> => {
    if (!authenticated) return { ok: false, message: 'Sign in before creating an API key.', fix: 'Use email, X or a Solana wallet.' };
    if (!walletsReady) return { ok: false, message: 'The Solana wallet is still loading.', fix: 'Wait a moment, then try again.' };
    if (wallet === undefined) {
      return { ok: false, message: 'No Solana wallet is attached to this account.', fix: 'Create a managed wallet, or connect Phantom in the account menu.' };
    }

    const challenge = await apiRequest('/api/v1/auth/siws/challenge', ChallengeSchema, {
      method: 'POST',
      body: { address: wallet.address },
    });
    if (!challenge.ok) return { ok: false, message: challenge.message, fix: challenge.fix };

    let signature: string;
    try {
      const signed = await signer.signMessage({ message: new TextEncoder().encode(challenge.value.message), wallet });
      signature = base58Encode(signed.signature);
    } catch (error) {
      return { ok: false, message: messageOf(error), fix: 'Approve the signature request in the Privy window, then retry.' };
    }

    const issued = await apiRequest('/api/v1/auth/siws/verify', SiwsKeySchema, {
      method: 'POST',
      body: { nonce: challenge.value.nonce, signature },
    });
    if (!issued.ok) return { ok: false, message: issued.message, fix: issued.fix };

    onApiKey(issued.value.key);
    return { ok: true, message: 'API key created. It is held for this tab only.' };
  }, [authenticated, onApiKey, signer, wallet, walletsReady]);

  const createWallet = useCallback(async (): Promise<ActionState> => {
    if (!authenticated) return { ok: false, message: 'Sign in before creating a wallet.', fix: 'Use email, X or a Solana wallet.' };
    if (wallet !== undefined) return { ok: false, message: 'This account already has a Solana wallet.', fix: 'Use Create API key.' };
    try {
      await creator.createWallet();
      return { ok: true, message: 'Managed Solana wallet created. Now create the API key.' };
    } catch (error) {
      return { ok: false, message: messageOf(error), fix: 'You can also connect Phantom, Backpack or Solflare from the account menu.' };
    }
  }, [authenticated, creator, wallet]);

  const signOut = useCallback(async () => {
    await logout();
  }, [logout]);

  const actions = useMemo<PrivyActions>(() => ({ logout: signOut, mintKey, createWallet }), [createWallet, mintKey, signOut]);

  useEffect(() => {
    onActions(actions);
    return () => onActions(null);
  }, [actions, onActions]);

  // The public "Sign in" button only raises a signal; wait until Privy is ready to open it.
  const handledSignal = useRef(0);
  useEffect(() => {
    if (loginSignal === 0 || loginSignal === handledSignal.current || !ready) return;
    handledSignal.current = loginSignal;
    if (!authenticated) login();
  }, [authenticated, login, loginSignal, ready]);

  return null;
}

/** Default export so AuthProvider can load Privy on demand, after first paint. */
export default function PrivyRoot(props: PrivyHostProps) {
  return (
    <PrivyProvider
      appId={env.privyAppId}
      config={{
        loginMethods: ['email', 'twitter', 'wallet'],
        appearance: {
          theme: 'dark',
          accentColor: '#AEF244',
          logo: '/brand/cognis-wordmark-light.png',
          walletChainType: 'solana-only',
        },
        embeddedWallets: {
          solana: { createOnLogin: 'users-without-wallets' },
        },
        externalWallets: {
          solana: { connectors: toSolanaWalletConnectors() },
        },
      }}
    >
      <PrivyHost {...props} />
    </PrivyProvider>
  );
}
