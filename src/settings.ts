import { TokenSet } from "./auth/googleAuth";
import { Manifest } from "./sync/types";

export interface GSyncSettings {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  rootFolder: string;
  ignorePatterns: string;   // newline-separated
  autoSync: boolean;
  intervalMinutes: number;
  syncOnStartup: boolean;
  tokens: TokenSet | null;
  manifest: Manifest;
}

export const DEFAULT_SETTINGS: GSyncSettings = {
  clientId: "",
  clientSecret: "",
  redirectUri: "https://YOUR_USERNAME.github.io/g-sync-callback/",
  rootFolder: "Obsidian/Vault",
  ignorePatterns: "",
  autoSync: false,
  intervalMinutes: 10,
  syncOnStartup: false,
  tokens: null,
  manifest: {},
};
