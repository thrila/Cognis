import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { sqliteDb, type TestDb } from "../../test/sqlite-db.js";
import { seededRandom } from "../core/random.js";
import type { Result } from "../model/errors.js";
import { fixedClock } from "../platform/clock.js";
import type { OAuthProvider } from "../platform/oauth.js";
import { newAccountRepository } from "../repository/accounts.js";
import { newAuthService } from "./auth.js";
import { newOAuthService, pkceChallenge, type OAuthService } from "./oauth.js";

// Both providers set up, each a fake that enforces PKCE and returns its own account ids.

const value = <T>(r: Result<T>): T => {
  if (!r.ok) throw new Error(`${r.error.code}: ${r.error.message}`);
  return r.value;
};

const fakeProvider = (name: string, subject: string, challenges = new Map<string, string>()): OAuthProvider => {
  return {
    authorizeUrl: (p) => {
      challenges.set(p.state, p.challenge);
      return `https://${name}.test/?state=${p.state}`;
    },
    account: async (code, verifier) => {
      if (challenges.get(code) !== (await pkceChallenge(verifier))) throw new Error("bad code");
      return { subject, handle: null };
    },
  };
};

let db: TestDb;
let oauth: OAuthService;
beforeEach(() => {
  db = sqliteDb();
  const clock = fixedClock(1_700_000_000_000);
  let n = 1n;
  let k = 0;
  const random = () => seededRandom(n++);
  const accounts = newAccountRepository(db);
  const auth = newAuthService(accounts, clock, random, () => (k++).toString(16).padStart(48, "b"));
  oauth = newOAuthService({ github: fakeProvider("github", "7"), google: fakeProvider("google", "7") }, accounts, auth, clock, random);
});
afterEach(() => db.close());

const stateOf = (url: string): string => new URL(url).searchParams.get("state") ?? "";

describe("OAuth with both providers", () => {
  it("a state issued for one provider is refused by the other, even with a code the other confirms", async () => {
    // Someone copies the challenge from a GitHub sign-in link into a Google one they build
    // themselves: Google would confirm the verifier, so only the state's provider stops it.
    const shared = new Map<string, string>();
    const db2 = sqliteDb();
    let n = 1n;
    const clock = fixedClock(1_700_000_000_000);
    const accounts = newAccountRepository(db2);
    const auth = newAuthService(accounts, clock, () => seededRandom(n++), () => "c".repeat(48));
    const crossed = newOAuthService({ github: fakeProvider("github", "7", shared), google: fakeProvider("google", "8", shared) }, accounts, auth, clock, () => seededRandom(n++));
    const state = stateOf(value(await crossed.start("github", "https://x/cb")).url);
    expect((await crossed.callback("google", state, state, "https://x/cb")).ok).toBe(false);
    db2.close();
  });

  it("the same account id at GitHub and at Google is two different users", async () => {
    const userOf = async (provider: string): Promise<string> => {
      const state = stateOf(value(await oauth.start(provider, "https://x/cb")).url);
      const { ticket } = value(await oauth.callback(provider, state, state, "https://x/cb"));
      return value(await oauth.redeem(ticket)).userId;
    };
    expect(await userOf("github")).not.toBe(await userOf("google"));
    expect(oauth.enabled()).toEqual(["github", "google"]);
  });
});

describe("Privy", () => {
  const with_ = (subject: (token: string) => Promise<string | null>) => {
    const db2 = sqliteDb();
    let n = 1n;
    let k = 0;
    const said: string[] = [];
    const clock = fixedClock(1_700_000_000_000);
    const accounts = newAccountRepository(db2);
    const auth = newAuthService(accounts, clock, () => seededRandom(n++), () => (k++).toString(16).padStart(48, "d"));
    return { db: db2, said, service: newOAuthService({}, accounts, auth, clock, () => seededRandom(n++), (m) => said.push(m), { appId: "app", subject }) };
  };
  it("gives one person one account, and a key each time", async () => {
    const { service } = with_((t) => Promise.resolve(`did:privy:${t}`));
    const [a, again, b] = [value(await service.privy("a")), value(await service.privy("a")), value(await service.privy("b"))];
    expect(again.userId).toBe(a.userId);
    expect(again.key).not.toBe(a.key);
    expect(b.userId).not.toBe(a.userId);
    expect([service.enabled(), service.privyApp()]).toEqual([[], "app"]);
  });
  // SPEC.md "Growth numbers": where an account first came from is written when it is made, only then.
  it("keeps the first source on the account it makes, and never changes it", async () => {
    const { service, db: own } = with_((t) => Promise.resolve(`did:privy:${t}`));
    await service.privy("a", "a.com");
    await service.privy("a", "later.com");
    await service.privy("b");
    await service.privy("b", "later.com");
    expect((await own.prepare("SELECT first_source FROM users ORDER BY rowid").all()).results).toEqual([{ first_source: "a.com" }, { first_source: null }]);
  });
  it("gives one account to two first sign-ins at once", async () => {
    const { service } = with_(() => Promise.resolve("did:privy:same"));
    const both = await Promise.all([service.privy("x"), service.privy("x")]);
    expect(new Set(both.map((r) => value(r).userId)).size).toBe(1);
  });
  it("MN-PV-1, MN-PV-3: refuses a bad token, and never writes a token to the log", async () => {
    const { service, said } = with_((t) => (t === "down" ? Promise.reject(new Error("HTTP 503")) : Promise.resolve(null)));
    expect(await service.privy("secret-token")).toMatchObject({ ok: false, error: { code: "unauthorized" } });
    expect(await service.privy("down")).toMatchObject({ ok: false, error: { fix: "Privy could not be reached; try again in a moment" } });
    expect(said).toEqual(["privy keys unavailable: HTTP 503"]);
    expect(await oauth.privy("t")).toMatchObject({ ok: false, error: { code: "not_found" } });
  });
});
