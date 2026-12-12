import { z } from "zod";

// GitHub and Google as OAuth 2.0 authorization-code providers with PKCE (RFC 7636). Each one
// builds its authorize URL, swaps a code for an access token, and reads the account's stable
// id. No scope beyond the account id is asked for: GitHub needs none, Google gets "openid".
// Every response is parsed with zod; a provider's error never becomes a signed-in user.

export type Fetch = (url: string, init: RequestInit) => Promise<Response>;

export interface AuthorizeParams {
  redirectUri: string;
  state: string;
  /** base64url(SHA-256(verifier)). */
  challenge: string;
}

export interface ProviderAccount {
  /** The provider's stable account id. */
  subject: string;
  /** A display name (the GitHub login); null when the provider gives none. */
  handle: string | null;
}

export interface OAuthProvider {
  authorizeUrl(p: AuthorizeParams): string;
  /** The account behind a code; rejects when the provider refuses it. */
  account(code: string, verifier: string, redirectUri: string): Promise<ProviderAccount>;
}

export interface ClientCredentials {
  clientId: string;
  clientSecret: string;
}

const TokenReply = z.object({ access_token: z.string().min(1).max(4096) });
const ErrorReply = z.object({ error: z.string().max(200) });

const formPost = (fields: Record<string, string>): RequestInit => ({
  method: "POST",
  headers: { accept: "application/json", "content-type": "application/x-www-form-urlencoded" },
  body: new URLSearchParams(fields).toString(),
});

async function json(res: Response, what: string): Promise<unknown> {
  const body: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const e = ErrorReply.safeParse(body);
    throw new Error(`${what}: HTTP ${String(res.status)}${e.success ? ` ${e.data.error}` : ""}`);
  }
  return body;
}

async function accessToken(fetcher: Fetch, url: string, fields: Record<string, string>): Promise<string> {
  const body = await json(await fetcher(url, formPost(fields)), "token exchange");
  const token = TokenReply.safeParse(body);
  if (token.success) return token.data.access_token;
  // GitHub answers 200 with {"error": ...} for a bad code.
  const e = ErrorReply.safeParse(body);
  throw new Error(`token exchange: ${e.success ? e.data.error : "no access_token"}`);
}

const GitHubUser = z.object({ id: z.number().int().positive(), login: z.string().min(1).max(100) });

export const githubProvider = (c: ClientCredentials, fetcher: Fetch): OAuthProvider => ({
  authorizeUrl: (p) =>
    `https://github.com/login/oauth/authorize?${new URLSearchParams({
      client_id: c.clientId,
      redirect_uri: p.redirectUri,
      state: p.state,
      code_challenge: p.challenge,
      code_challenge_method: "S256",
      allow_signup: "true",
    }).toString()}`,
  account: async (code, verifier, redirectUri) => {
    const token = await accessToken(fetcher, "https://github.com/login/oauth/access_token", {
      client_id: c.clientId,
      client_secret: c.clientSecret,
      code,
      redirect_uri: redirectUri,
      code_verifier: verifier,
    });
    const user = GitHubUser.safeParse(
      await json(await fetcher("https://api.github.com/user", { headers: { accept: "application/vnd.github+json", authorization: `Bearer ${token}`, "user-agent": "cognis" } }), "user"),
    );
    if (!user.success) throw new Error("GitHub user reply did not parse");
    return { subject: String(user.data.id), handle: user.data.login };
  },
});

const GoogleUser = z.object({ sub: z.string().min(1).max(255) });

export const googleProvider = (c: ClientCredentials, fetcher: Fetch): OAuthProvider => ({
  authorizeUrl: (p) =>
    `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({
      client_id: c.clientId,
      redirect_uri: p.redirectUri,
      response_type: "code",
      scope: "openid",
      state: p.state,
      code_challenge: p.challenge,
      code_challenge_method: "S256",
      prompt: "select_account",
    }).toString()}`,
  account: async (code, verifier, redirectUri) => {
    const token = await accessToken(fetcher, "https://oauth2.googleapis.com/token", {
      client_id: c.clientId,
      client_secret: c.clientSecret,
      code,
      code_verifier: verifier,
      grant_type: "authorization_code",
      redirect_uri: redirectUri,
    });
    const user = GoogleUser.safeParse(await json(await fetcher("https://openidconnect.googleapis.com/v1/userinfo", { headers: { authorization: `Bearer ${token}` } }), "userinfo"));
    if (!user.success) throw new Error("Google userinfo reply did not parse");
    return { subject: user.data.sub, handle: null };
  },
});
