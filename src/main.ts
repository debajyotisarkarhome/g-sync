// src/main.ts
import { Notice, Plugin } from "obsidian";
import { DEFAULT_SETTINGS, GSyncSettings } from "./settings";
import { GSyncSettingTab } from "./ui/settingsTab";
import { MegaSession } from "./mega/megaSession";
import { MegaClient, MegaStorageLike } from "./mega/megaClient";
import { IgnoreFilter } from "./ignore";
import { SyncEngine, WriteAdapterLike } from "./sync/engine";
import { Manifest } from "./sync/types";

export default class GSyncPlugin extends Plugin {
  settings!: GSyncSettings;
  session!: MegaSession;
  private client!: MegaClient;
  private engine!: SyncEngine;
  private intervalId: number | null = null;

  async onload() {
    await this.loadSettings();

    this.session = new MegaSession(
      () => ({ email: this.settings.email, password: this.settings.password }),
      async (email, password) => {
        // Import lazily so the heavy crypto module only loads when actually logging in.
        const { Storage } = await import("megajs");
        const storage = new Storage({ email, password });
        await storage.ready;
        return storage as unknown as MegaStorageLike;
      }
    );
    this.client = new MegaClient(() => this.session.getStorage());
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

    this.addSettingTab(new GSyncSettingTab(this.app, this));

    this.reconfigureAutoSync();
    if (this.settings.syncOnStartup && this.isAuthed()) {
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
  }

  isAuthed(): boolean {
    return !!this.settings.email && !!this.settings.password;
  }

  /** Call when email/password change so the next sync re-logs-in. */
  onCredentialsChanged() {
    this.session.reset();
  }

  async testConnection() {
    if (!this.isAuthed()) { new Notice("g-sync: enter your MEGA email and password first."); return; }
    try {
      this.session.reset();
      await this.session.getStorage();
      new Notice("g-sync: connected to MEGA.");
    } catch (e) {
      new Notice("g-sync: MEGA login failed — " + ((e as Error)?.message ?? String(e)));
    }
  }

  async signOut() {
    this.settings.email = "";
    this.settings.password = "";
    this.session.reset();
    await this.saveSettings();
  }

  reconfigureAutoSync() {
    if (this.intervalId !== null) { window.clearInterval(this.intervalId); this.intervalId = null; }
    if (this.settings.autoSync) {
      const ms = Math.max(1, this.settings.intervalMinutes) * 60_000;
      this.intervalId = window.setInterval(() => this.syncNow(true), ms);
    }
  }

  async syncNow(silent = false) {
    if (!this.isAuthed()) {
      if (!silent) new Notice("g-sync: enter your MEGA email and password in settings first.");
      return;
    }
    // Apply any edited ignore patterns / folder before syncing. Reaches SyncEngine's
    // `private deps` (a plain JS property at runtime); keep these field names in sync with engine.ts.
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
      if (/credential|login|password|email/i.test(msg)) {
        new Notice("g-sync: MEGA login failed — check your email/password in Settings → g-sync.");
      } else {
        new Notice("g-sync: sync failed — " + msg);
      }
    }
  }
}
