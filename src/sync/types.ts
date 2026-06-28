export interface LocalEntry { path: string; md5: string; mtime: number; size: number; }
export interface RemoteEntry { path: string; nodeId: string; size: number; mtime: number; }
export interface ManifestEntry { md5: string; nodeId: string; size: number; }
export type Manifest = Record<string, ManifestEntry>;

export type ActionType = "upload" | "download" | "deleteRemote" | "deleteLocal";
export interface Action { type: ActionType; path: string; }
