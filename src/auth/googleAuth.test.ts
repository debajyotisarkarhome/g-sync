import { GoogleAuth, TokenSet } from "./googleAuth";

jest.mock("obsidian");
import { requestUrl } from "obsidian";
const mockedRequest = requestUrl as jest.MockedFunction<typeof requestUrl>;

const config = { clientId: "cid", clientSecret: "sec", redirectUri: "https://cb.example/" };

function makeAuth(initial: TokenSet | null = null) {
  let stored = initial;
  const save = jest.fn(async (t: TokenSet | null) => { stored = t; });
  const auth = new GoogleAuth(config, () => stored, save);
  return { auth, save, get: () => stored };
}

beforeEach(() => mockedRequest.mockReset());

describe("GoogleAuth", () => {
  test("buildAuthUrl includes client id, scope, PKCE challenge and state", async () => {
    const { auth } = makeAuth();
    const { url, state } = await auth.buildAuthUrl();
    expect(url).toContain("client_id=cid");
    expect(url).toContain("code_challenge_method=S256");
    expect(url).toContain("scope=https%3A%2F%2Fwww.googleapis.com%2Fauth%2Fdrive.file");
    expect(url).toContain(`state=${state}`);
    expect(url).toContain("access_type=offline");
  });

  test("exchangeCode stores tokens", async () => {
    const { auth, get } = makeAuth();
    const { state } = await auth.buildAuthUrl();
    mockedRequest.mockResolvedValueOnce({ json: { access_token: "at", refresh_token: "rt", expires_in: 3600 } } as any);
    await auth.exchangeCode("thecode", state);
    expect(get()!.accessToken).toBe("at");
    expect(get()!.refreshToken).toBe("rt");
    expect(auth.isAuthed()).toBe(true);
    const body = (mockedRequest.mock.calls[0][0] as any).body as string;
    expect(body).toContain("client_secret=sec");
    expect(body).toContain("code_verifier=");
    expect(body).toContain("grant_type=authorization_code");
  });

  test("exchangeCode throws on an error token response", async () => {
    const { auth, get } = makeAuth();
    const { state } = await auth.buildAuthUrl();
    mockedRequest.mockResolvedValueOnce({ json: { error: "invalid_grant", error_description: "bad code" } } as any);
    await expect(auth.exchangeCode("c", state)).rejects.toThrow(/bad code/);
    expect(get()).toBeNull();
  });

  test("exchangeCode rejects unknown state", async () => {
    const { auth } = makeAuth();
    await expect(auth.exchangeCode("c", "bogus")).rejects.toThrow(/state/i);
  });

  test("getAccessToken refreshes when expired", async () => {
    const { auth, get } = makeAuth({ accessToken: "old", refreshToken: "rt", expiresAt: 0 });
    mockedRequest.mockResolvedValueOnce({ json: { access_token: "fresh", expires_in: 3600 } } as any);
    const t = await auth.getAccessToken();
    expect(t).toBe("fresh");
    expect(get()!.accessToken).toBe("fresh");
    const body = (mockedRequest.mock.calls[0][0] as any).body as string;
    expect(body).toContain("grant_type=refresh_token");
  });

  test("getAccessToken returns cached token when still valid", async () => {
    const { auth } = makeAuth({ accessToken: "valid", refreshToken: "rt", expiresAt: Date.now() + 600000 });
    expect(await auth.getAccessToken()).toBe("valid");
    expect(mockedRequest).not.toHaveBeenCalled();
  });
});
