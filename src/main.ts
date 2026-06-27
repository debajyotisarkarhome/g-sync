import { Notice, Plugin } from "obsidian";
import { DEFAULT_SETTINGS, GSyncSettings } from "./settings";
import { GSyncSettingTab } from "./ui/settingsTab";
import { GoogleAuth, TokenSet } from "./auth/googleAuth";
import { DriveClient } from "./drive/driveClient";
import { IgnoreFilter } from "./ignore";
import { SyncEngine, WriteAdapterLike } from "./sync/engine";
import { Manifest } from "./sync/types";

export default class GSyncPlugin extends Plugin {
  settings!: GSyncSettings;
  auth!: GoogleAuth;
  private client!: DriveClient;
  private engine!: SyncEngine;
  private intervalId: number | null = null;

  async onload() {
    await this.loadSettings();

    this.auth = new GoogleAuth(
      { clientId: this.settings.clientId, clientSecret: this.settings.clientSecret, redirectUri: this.settings.redirectUri },
      () => this.settings.tokens,
      async (t: TokenSet | null) => { this.settings.tokens = t; await this.saveSettings(); }
    );
    this.client = new DriveClient(() => this.auth.getAccessToken());
    this.engine = new SyncEngine({
      adapter: this.app.vault.adapter as unknown as WriteAdapterLike,
      client: this.client,
      ignore: new IgnoreFilter(this.settings.ignorePatterns.split("\n")),
      rootName: this.settings.rootFolder,
      loadManifest: () => this.settings.manifest,
      saveManifest: async (m: Manifest) => { this.settings.manifest = m; await this.saveSettings(); },
      log: (msg) => console.log(msg),
    });

    this.addRibbonIcon("refresh-cw", "g-sync: Sync now", () => this.syncNow());
    this.addCommand({ id: "sync-now", name: "Sync now", callback: () => this.syncNow() });

    this.registerObsidianProtocolHandler("g-sync-callback", async (params) => {
      if (params.error) {
        new Notice("g-sync: authentication cancelled — " + (params.error_description ?? params.error));
        return;
      }
      try {
        await this.auth.exchangeCode(params.code, params.state);
        new Notice("g-sync: connected to Google Drive.");
      } catch (e) {
        new Notice("g-sync: authentication failed. " + (e as Error).message);
      }
    });

    this.addSettingTab(new GSyncSettingTab(this.app, this));

    this.reconfigureAutoSync();
    if (this.settings.syncOnStartup && this.auth.isAuthed()) {
      this.syncNow();
    }
  }

  onunload() {
    if (this.intervalId !== null) window.clearInterval(this.intervalId);
  }

  async loadSettings() {
    this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());
  }

  async saveSettings() {
    await this.saveData(this.settings);
    // Keep the live auth config in sync with edited credentials.
    // NOTE: reaches GoogleAuth's `private config` field (a plain JS property at
    // runtime); keep this field name in sync with googleAuth.ts if renamed.
    if (this.auth) {
      (this.auth as any).config = {
        clientId: this.settings.clientId,
        clientSecret: this.settings.clientSecret,
        redirectUri: this.settings.redirectUri,
      };
    }
  }

  async startAuth() {
    if (!this.settings.clientId || !this.settings.clientSecret) {
      new Notice("g-sync: enter your Client ID and Client secret first.");
      return;
    }
    const { url } = await this.auth.buildAuthUrl();
    window.open(url, "_blank");
  }

  reconfigureAutoSync() {
    // Manage the timer manually (cleared here on reconfigure and in onunload).
    // We avoid registerInterval(): it has no de-register, so calling it on every
    // settings save would accumulate stale entries in Obsidian's cleanup list.
    if (this.intervalId !== null) { window.clearInterval(this.intervalId); this.intervalId = null; }
    if (this.settings.autoSync) {
      const ms = Math.max(1, this.settings.intervalMinutes) * 60_000;
      this.intervalId = window.setInterval(() => this.syncNow(true), ms);
    }
  }

  async syncNow(silent = false) {
    if (!this.auth.isAuthed()) {
      if (!silent) new Notice("g-sync: connect your Google account in settings first.");
      return;
    }
    // Apply any edited ignore patterns / folder before syncing. Reaches
    // SyncEngine's `private deps` (a plain JS property at runtime); keep these
    // field names in sync with engine.ts if renamed.
    (this.engine as any).deps.ignore = new IgnoreFilter(this.settings.ignorePatterns.split("\n"));
    (this.engine as any).deps.rootName = this.settings.rootFolder;
    try {
      if (!silent) new Notice("g-sync: syncing…");
      const r = await this.engine.sync();
      if (r.skipped) { if (!silent) new Notice("g-sync: a sync is already running."); return; }
      const msg = `g-sync: ↑${r.uploaded} ↓${r.downloaded} ✗local ${r.deletedLocal} ✗remote ${r.deletedRemote}`;
      if (!silent || r.uploaded + r.downloaded + r.deletedLocal + r.deletedRemote > 0) new Notice(msg);
    } catch (e) {
      console.error(e);
      const msg = (e as Error).message ?? "";
      if (/auth|token|refresh/i.test(msg)) {
        new Notice("g-sync: your Google session expired — reconnect in Settings → g-sync.");
      } else {
        new Notice("g-sync: sync failed — " + msg);
      }
    }
  }
}
