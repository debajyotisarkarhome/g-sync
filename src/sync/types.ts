export interface LocalEntry { path: string; md5: string; mtime: number; }
export interface RemoteEntry { path: string; fileId: string; md5: string; mtime: number; }
export interface ManifestEntry { md5: string; driveFileId: string; }
export type Manifest = Record<string, ManifestEntry>;

export type ActionType = "upload" | "download" | "deleteRemote" | "deleteLocal";
export interface Action { type: ActionType; path: string; }
