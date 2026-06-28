import { Manifest } from "./sync/types";

export interface GSyncSettings {
  email: string;
  password: string;
  rootFolder: string;
  ignorePatterns: string;   // newline-separated
  autoSync: boolean;
  intervalMinutes: number;
  syncOnStartup: boolean;
  manifest: Manifest;
}

export const DEFAULT_SETTINGS: GSyncSettings = {
  email: "",
  password: "",
  rootFolder: "Obsidian/Vault",
  ignorePatterns: "",
  autoSync: false,
  intervalMinutes: 10,
  syncOnStartup: false,
  manifest: {},
};
