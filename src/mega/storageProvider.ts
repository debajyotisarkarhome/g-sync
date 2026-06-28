export interface RemoteNode {
  id: string;        // MEGA nodeId
  name: string;
  size: number;
  mtime: number;     // ms since epoch
  isFolder: boolean;
}

export interface StorageProvider {
  /** Resolve (creating if needed) a "/"-separated folder path; returns the leaf folder's nodeId. */
  ensureRootFolder(path: string): Promise<string>;
  listChildren(folderId: string): Promise<RemoteNode[]>;
  getOrCreateFolder(name: string, parentId: string): Promise<string>;
  /** Upload a NEW node. If existingId is given, delete that old node after a successful upload. */
  uploadFile(parentId: string, name: string, data: ArrayBuffer, existingId?: string): Promise<RemoteNode>;
  downloadFile(fileId: string): Promise<ArrayBuffer>;
  deleteFile(fileId: string): Promise<void>;
}
