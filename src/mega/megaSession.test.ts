// src/mega/megaSession.test.ts
import { MegaSession } from "./megaSession";

describe("MegaSession", () => {
  test("logs in once and caches storage", async () => {
    let logins = 0;
    const session = new MegaSession(
      () => ({ email: "e", password: "p" }),
      async () => { logins++; return { root: {} as any, files: {} }; }
    );
    const a = await session.getStorage();
    const b = await session.getStorage();
    expect(a).toBe(b);
    expect(logins).toBe(1);
  });

  test("concurrent getStorage logs in once", async () => {
    let logins = 0;
    const session = new MegaSession(
      () => ({ email: "e", password: "p" }),
      async () => { logins++; return { root: {} as any, files: {} }; }
    );
    await Promise.all([session.getStorage(), session.getStorage()]);
    expect(logins).toBe(1);
  });

  test("reset forces a fresh login", async () => {
    let logins = 0;
    const session = new MegaSession(
      () => ({ email: "e", password: "p" }),
      async () => { logins++; return { root: {} as any, files: {} }; }
    );
    await session.getStorage();
    session.reset();
    await session.getStorage();
    expect(logins).toBe(2);
  });

  test("getStorage throws when credentials are missing", async () => {
    const session = new MegaSession(
      () => ({ email: "", password: "" }),
      async () => ({ root: {} as any, files: {} })
    );
    await expect(session.getStorage()).rejects.toThrow(/credential/i);
  });

  test("hasCreds reflects credential presence", () => {
    const withCreds = new MegaSession(() => ({ email: "e", password: "p" }), async () => ({ root: {} as any, files: {} }));
    const without = new MegaSession(() => ({ email: "", password: "p" }), async () => ({ root: {} as any, files: {} }));
    expect(withCreds.hasCreds()).toBe(true);
    expect(without.hasCreds()).toBe(false);
  });

  // C: hasCreds with empty password
  test("hasCreds is false when password is empty", () => {
    const session = new MegaSession(() => ({ email: "e", password: "" }), async () => ({ root: {} as any, files: {} }));
    expect(session.hasCreds()).toBe(false);
  });

  // A: reset()-mid-flight race regression test
  test("reset during an in-flight login does not cache the stale session", async () => {
    let resolveFirstLogin: (s: any) => void = () => {};
    let logins = 0;
    const staleStorage = { root: { stale: true } as any, files: {} };
    const freshStorage = { root: { fresh: true } as any, files: {} };
    const session = new MegaSession(
      () => ({ email: "e", password: "p" }),
      () => {
        logins++;
        if (logins === 1) {
          // first login: deferred so we can interleave reset()
          return new Promise((res) => { resolveFirstLogin = res; });
        }
        // second login: resolves immediately
        return Promise.resolve(freshStorage);
      }
    );
    const first = session.getStorage();          // starts login #1 (pending)
    session.reset();                             // discard mid-flight — clears pending
    resolveFirstLogin(staleStorage);             // login #1 resolves AFTER reset
    const firstResult = await first;             // first call still resolves to stale storage
    expect(firstResult).toBe(staleStorage);      // the caller gets the value; it's just not cached
    const secondResult = await session.getStorage(); // must trigger a SECOND login, not reuse stale
    expect(logins).toBe(2);
    expect(secondResult).toBe(freshStorage);     // fresh session, not the stale one
  });

  // B: login-failure → retry test
  test("login failure clears pending and allows retry", async () => {
    let callCount = 0;
    const session = new MegaSession(
      () => ({ email: "e", password: "p" }),
      async () => {
        callCount++;
        if (callCount === 1) throw new Error("auth failed");
        return { root: {} as any, files: {} };
      }
    );
    // First call should reject
    await expect(session.getStorage()).rejects.toThrow("auth failed");
    expect(callCount).toBe(1);
    // Second call should succeed with a fresh login
    const result = await session.getStorage();
    expect(result).toBeDefined();
    expect(callCount).toBe(2);
  });
});
