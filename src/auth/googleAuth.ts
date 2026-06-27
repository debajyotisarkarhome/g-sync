import { requestUrl } from "obsidian";
import { randomVerifier, challengeFromVerifier } from "./pkce";

const AUTH_ENDPOINT = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token";
const SCOPE = "https://www.googleapis.com/auth/drive.file";

export interface AuthConfig { clientId: string; clientSecret: string; redirectUri: string; }
export interface TokenSet { accessToken: string; refreshToken: string; expiresAt: number; }

export class GoogleAuth {
  private pendingVerifiers = new Map<string, string>(); // state -> code_verifier

  constructor(
    private config: AuthConfig,
    private load: () => TokenSet | null,
    private save: (t: TokenSet | null) => Promise<void>
  ) {}

  isAuthed(): boolean {
    const t = this.load();
    return !!t && !!t.refreshToken;
  }

  async buildAuthUrl(): Promise<{ url: string; state: string }> {
    const verifier = randomVerifier();
    const challenge = await challengeFromVerifier(verifier);
    const state = randomVerifier(24);
    this.pendingVerifiers.set(state, verifier);
    const params = {
      client_id: this.config.clientId,
      redirect_uri: this.config.redirectUri,
      response_type: "code",
      scope: SCOPE,
      code_challenge: challenge,
      code_challenge_method: "S256",
      access_type: "offline",
      prompt: "consent",
      state,
    };
    const queryString = Object.entries(params)
      .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
      .join("&");
    return { url: `${AUTH_ENDPOINT}?${queryString}`, state };
  }

  async exchangeCode(code: string, state: string): Promise<void> {
    const verifier = this.pendingVerifiers.get(state);
    if (!verifier) throw new Error("Unknown or expired auth state");
    this.pendingVerifiers.delete(state);
    const body = new URLSearchParams({
      client_id: this.config.clientId,
      client_secret: this.config.clientSecret,
      code,
      code_verifier: verifier,
      grant_type: "authorization_code",
      redirect_uri: this.config.redirectUri,
    }).toString();
    const res = await requestUrl({
      url: TOKEN_ENDPOINT,
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body,
    });
    const j = res.json;
    if (!j.access_token) throw new Error(j.error_description ?? j.error ?? "Token exchange failed");
    await this.save({
      accessToken: j.access_token,
      refreshToken: j.refresh_token,
      expiresAt: Date.now() + j.expires_in * 1000,
    });
  }

  async getAccessToken(): Promise<string> {
    const t = this.load();
    if (!t) throw new Error("Not authenticated");
    if (Date.now() < t.expiresAt - 60000) return t.accessToken;

    const body = new URLSearchParams({
      client_id: this.config.clientId,
      client_secret: this.config.clientSecret,
      refresh_token: t.refreshToken,
      grant_type: "refresh_token",
    }).toString();
    const res = await requestUrl({
      url: TOKEN_ENDPOINT,
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body,
    });
    const j = res.json;
    if (!j.access_token) throw new Error(j.error_description ?? j.error ?? "Token refresh failed");
    const next: TokenSet = {
      accessToken: j.access_token,
      refreshToken: j.refresh_token ?? t.refreshToken,
      expiresAt: Date.now() + j.expires_in * 1000,
    };
    await this.save(next);
    return next.accessToken;
  }

  async signOut(): Promise<void> {
    await this.save(null);
  }
}
