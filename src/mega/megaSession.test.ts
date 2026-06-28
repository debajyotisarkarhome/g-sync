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
});
