import type { Random } from "../core/random.js";
import { appError, fail, ok, type Result } from "../model/errors.js";
import { newId } from "../model/ids.js";
import type { Clock } from "../platform/clock.js";
import { randomHex } from "../platform/entropy.js";
import { sha256Bytes, sha256Hex } from "../platform/hash.js";
import type { OAuthProvider, ProviderAccount } from "../platform/oauth.js";
import type { PrivyTokens } from "../platform/privy.js";
import type { AccountRepository, Provider } from "../repository/accounts.js";
import { SIGNED_IN_MS, type AuthService, type IssuedKey } from "./auth.js";

// Sign-in with GitHub or Google (docs/CHECKLIST.md section 10): the OAuth 2.0 authorization-code
// flow with state and PKCE.
//
// - start: a fresh state and PKCE verifier, stored for STATE_TTL_MS; the browser goes to the
//   provider with the state and the verifier's challenge.
// - callback: the state must be one this server issued for this provider, unused and unexpired
//   (it is used up here, so a replayed callback fails). The account comes only from the
//   provider's token exchange and user endpoint, never from the request.
// - The callback does not put an API key in a URL: it issues a single-use ticket, stored as a
//   SHA-256 and valid for TICKET_TTL_MS, and the web app swaps it for a key (redeem).

export const PROVIDERS = ["github", "google"] as const;
type Redirecting = (typeof PROVIDERS)[number];
export const STATE_TTL_MS = 10 * 60_000;
export const TICKET_TTL_MS = 2 * 60_000;

export const isProvider = (p: string): p is Redirecting => PROVIDERS.some((x) => x === p);

export interface OAuthService {
  /** The providers this server has credentials for. */
  enabled(): Redirecting[];
  /** Privy's public app id, or null when Privy sign-in is off. */
  privyApp(): string | null;
  /** A Privy access token for a new API key (SPEC.md MN-PV-1). */
  privy(token: string, firstSource?: string | null): Promise<Result<IssuedKey>>;
  /** Where to send the browser to sign in. */
  start(provider: string, redirectUri: string): Promise<Result<{ url: string }>>;
  /** The provider sent the browser back: returns the ticket for the web app. */
  callback(provider: string, state: string, code: string, redirectUri: string): Promise<Result<{ ticket: string }>>;
  /** A ticket from callback, once, for a new API key. */
  redeem(ticket: string): Promise<Result<IssuedKey>>;
}

const base64url = (bytes: Uint8Array): string => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

export const pkceChallenge = async (verifier: string): Promise<string> => base64url(await sha256Bytes(new TextEncoder().encode(verifier)));

const refused = <T>(fix = "start the sign-in again"): Result<T> => fail(appError("unauthorized", "sign-in refused", { fix }));

class OAuth implements OAuthService {
  constructor(
    private readonly providers: Partial<Record<Redirecting, OAuthProvider>>,
    private readonly accounts: AccountRepository,
    private readonly auth: AuthService,
    private readonly clock: Clock,
    private readonly random: () => Random,
    private readonly log: (message: string) => void,
    private readonly tokens: PrivyTokens | null,
  ) {}

  privyApp(): string | null {
    return this.tokens?.appId ?? null;
  }

  async privy(token: string, firstSource: string | null = null): Promise<Result<IssuedKey>> {
    if (this.tokens === null) return fail(appError("not_found", "sign-in with Privy is not set up here", { fix: "use a wallet or an API key" }));
    let subject: string | null;
    try {
      subject = await this.tokens.subject(token, this.clock.now());
    } catch (e) {
      this.log(`privy keys unavailable: ${e instanceof Error ? e.message : String(e)}`);
      return refused("Privy could not be reached; try again in a moment");
    }
    if (subject === null) return refused();
    return ok(await this.auth.addKey(await this.userOf("privy", { subject, handle: null }, firstSource), "privy", SIGNED_IN_MS));
  }

  /** The user an outside account signs in, made on its first visit. */
  private async userOf(provider: Provider, account: ProviderAccount, firstSource: string | null = null): Promise<string> {
    const known = (await this.accounts.getIdentity(provider, account.subject))?.userId;
    if (known !== undefined) return known;
    const now = this.clock.now();
    const fresh = newId("usr", this.random());
    try {
      await this.accounts.createUserWithIdentity({ id: fresh, walletPubkey: null, createdAt: now, firstSource }, { provider, subject: account.subject, userId: fresh, handle: account.handle, createdAt: now });
      return fresh;
    } catch (e) {
      // Two first sign-ins of one account at once: the other one's insert won.
      const won = (await this.accounts.getIdentity(provider, account.subject))?.userId;
      if (won === undefined) throw e;
      return won;
    }
  }

  enabled(): Redirecting[] {
    return PROVIDERS.filter((p) => this.providers[p] !== undefined);
  }

  private provider(name: string): OAuthProvider | null {
    return isProvider(name) ? (this.providers[name] ?? null) : null;
  }

  async start(name: string, redirectUri: string): Promise<Result<{ url: string }>> {
    const p = this.provider(name);
    if (p === null) return fail(appError("not_found", `sign-in with ${name} is not set up here`, { fix: "use a wallet or an API key" }));
    const state = randomHex(16);
    // 64 hex characters: inside PKCE's 43–128.
    const verifier = randomHex(32);
    await this.accounts.addOAuthState({ state, provider: name, verifier, expiresAt: this.clock.now() + STATE_TTL_MS, usedAt: null });
    return ok({ url: p.authorizeUrl({ redirectUri, state, challenge: await pkceChallenge(verifier) }) });
  }

  async callback(name: string, state: string, code: string, redirectUri: string): Promise<Result<{ ticket: string }>> {
    const p = this.provider(name);
    if (p === null || !isProvider(name)) return refused();
    const row = await this.accounts.takeOAuthState(state, this.clock.now());
    // A state issued for the other provider is refused too: it cannot be replayed across them.
    if (row?.provider !== name) return refused();
    let account;
    try {
      account = await p.account(code, row.verifier, redirectUri);
    } catch (e) {
      this.log(`${name} sign-in failed: ${e instanceof Error ? e.message : String(e)}`);
      return refused(`${name} did not confirm the sign-in; start it again`);
    }
    const userId = await this.userOf(name, account);
    const now = this.clock.now();
    const ticket = randomHex(32);
    await this.accounts.addLoginTicket({ ticketHash: await sha256Hex(ticket), userId, provider: name, expiresAt: now + TICKET_TTL_MS, usedAt: null });
    return ok({ ticket });
  }

  async redeem(ticket: string): Promise<Result<IssuedKey>> {
    if (!/^[0-9a-f]{64}$/.test(ticket)) return refused();
    const row = await this.accounts.takeLoginTicket(await sha256Hex(ticket), this.clock.now());
    if (row === null) return refused();
    return ok(await this.auth.addKey(row.userId, row.provider, SIGNED_IN_MS));
  }
}

export const newOAuthService = (
  providers: Partial<Record<Redirecting, OAuthProvider>>,
  accounts: AccountRepository,
  auth: AuthService,
  clock: Clock,
  random: () => Random,
  log: (message: string) => void = () => undefined,
  tokens: PrivyTokens | null = null,
): OAuthService => new OAuth(providers, accounts, auth, clock, random, log, tokens);
