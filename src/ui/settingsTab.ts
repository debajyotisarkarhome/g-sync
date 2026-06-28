// src/ui/settingsTab.ts
import { App, Notice, PluginSettingTab, Setting } from "obsidian";
import type GSyncPlugin from "../main";
import type { GSyncSettings } from "../settings";

export class GSyncSettingTab extends PluginSettingTab {
  constructor(app: App, private plugin: GSyncPlugin) {
    super(app, plugin);
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();
    containerEl.createEl("h2", { text: "g-sync — MEGA" });

    const s = this.plugin.settings as GSyncSettings;

    new Setting(containerEl)
      .setName("MEGA email")
      .setDesc("The email address of your MEGA account.")
      .addText((t) => t.setValue(s.email).onChange(async (v) => {
        s.email = v.trim(); await this.plugin.saveSettings(); this.plugin.onCredentialsChanged();
      }));

    new Setting(containerEl)
      .setName("MEGA password")
      .setDesc("Stored locally in this vault's plugin data. 2FA accounts are not supported.")
      .addText((t) => { t.inputEl.type = "password"; t.setValue(s.password).onChange(async (v) => {
        s.password = v; await this.plugin.saveSettings(); this.plugin.onCredentialsChanged();
      }); });

    new Setting(containerEl)
      .setName("MEGA folder")
      .setDesc("Folder path in your MEGA drive to sync into (created if missing).")
      .addText((t) => t.setValue(s.rootFolder).onChange(async (v) => { s.rootFolder = v.trim() || "Obsidian/Vault"; await this.plugin.saveSettings(); }));

    new Setting(containerEl)
      .setName("Ignore patterns")
      .setDesc("One gitignore-style pattern per line. (.obsidian is always excluded.)")
      .addTextArea((t) => t.setValue(s.ignorePatterns).onChange(async (v) => { s.ignorePatterns = v; await this.plugin.saveSettings(); }));

    new Setting(containerEl)
      .setName("Auto-sync")
      .setDesc("Periodically sync in the background.")
      .addToggle((t) => t.setValue(s.autoSync).onChange(async (v) => { s.autoSync = v; await this.plugin.saveSettings(); this.plugin.reconfigureAutoSync(); }));

    new Setting(containerEl)
      .setName("Auto-sync interval (minutes)")
      .addText((t) => {
        t.inputEl.type = "number";
        t.inputEl.min = "1";
        t.setValue(String(s.intervalMinutes)).onChange(async (v) => {
          const n = parseInt(v, 10);
          s.intervalMinutes = Number.isFinite(n) && n > 0 ? n : 10;
          await this.plugin.saveSettings(); this.plugin.reconfigureAutoSync();
        });
      });

    new Setting(containerEl)
      .setName("Sync on startup")
      .addToggle((t) => t.setValue(s.syncOnStartup).onChange(async (v) => { s.syncOnStartup = v; await this.plugin.saveSettings(); }));

    new Setting(containerEl)
      .setName("Account")
      .setDesc(this.plugin.isAuthed() ? "Credentials saved." : "No credentials set.")
      .addButton((b) => b.setButtonText("Test connection").onClick(() => this.plugin.testConnection()))
      .addButton((b) => b.setButtonText("Sign out").onClick(async () => { await this.plugin.signOut(); new Notice("Signed out of g-sync."); this.display(); }));

    new Setting(containerEl)
      .setName("Sync now")
      .addButton((b) => b.setButtonText("Sync").onClick(() => this.plugin.syncNow()));
  }
}
