// src/mega/megaSession.ts
import { MegaStorageLike } from "./megaClient";

export type LoginFn = (email: string, password: string) => Promise<MegaStorageLike>;

export class MegaSession {
  private storage: MegaStorageLike | null = null;
  private pending: Promise<MegaStorageLike> | null = null;

  constructor(
    private getCreds: () => { email: string; password: string },
    private login: LoginFn
  ) {}

  hasCreds(): boolean {
    const { email, password } = this.getCreds();
    return !!email && !!password;
  }

  reset(): void {
    this.storage = null;
    this.pending = null;
  }

  async getStorage(): Promise<MegaStorageLike> {
    if (this.storage) return this.storage;
    if (this.pending) return this.pending;
    const { email, password } = this.getCreds();
    if (!email || !password) throw new Error("MEGA credentials are not set");
    const p = this.login(email, password)
      .then((s) => { if (this.pending === p) { this.storage = s; this.pending = null; } return s; })
      .catch((e) => { if (this.pending === p) this.pending = null; throw e; });
    this.pending = p;
    return this.pending;
  }
}
