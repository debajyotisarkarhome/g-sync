import { randomVerifier, challengeFromVerifier } from "./pkce";

describe("pkce", () => {
  test("verifier is URL-safe and long enough", () => {
    const v = randomVerifier();
    expect(v.length).toBeGreaterThanOrEqual(43);
    expect(v).toMatch(/^[A-Za-z0-9\-._~]+$/);
  });
  test("challenge is deterministic base64url for a known verifier", async () => {
    // RFC 7636 Appendix B test vector.
    const c = await challengeFromVerifier("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk");
    expect(c).toBe("E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
  });
});
