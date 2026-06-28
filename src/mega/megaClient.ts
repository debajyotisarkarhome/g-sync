// src/mega/megaClient.ts
import { RemoteNode, StorageProvider } from "./storageProvider";

// Structural subset of megajs we rely on (keeps us off the lib's exact types).
export interface MegaNodeLike {
  nodeId: string;
  name: string;
  size?: number;
  timestamp?: number;       // seconds
  directory?: boolean;
  children?: MegaNodeLike[];
  mkdir?(name: string): Promise<MegaNodeLike>;
  upload?(name: string, data: Uint8Array): { complete: Promise<MegaNodeLike> };
  downloadBuffer?(): Promise<ArrayBuffer | Uint8Array>;
  delete?(permanent: boolean): Promise<unknown>;
}
export interface MegaStorageLike {
  root: MegaNodeLike;
  files: Record<string, MegaNodeLike>;
}

function toRemoteNode(n: MegaNodeLike): RemoteNode {
  return {
    id: n.nodeId,
    name: n.name,
    size: n.size ?? 0,
    mtime: (n.timestamp ?? 0) * 1000,
    isFolder: !!n.directory,
  };
}

export class MegaClient implements StorageProvider {
  constructor(private getStorage: () => Promise<MegaStorageLike>) {}

  private async node(id: string): Promise<MegaNodeLike> {
    const s = await this.getStorage();
    const n = s.files[id];
    if (!n) throw new Error(`MEGA node not found: ${id}`);
    return n;
  }

  async listChildren(folderId: string): Promise<RemoteNode[]> {
    const n = await this.node(folderId);
    return (n.children ?? []).map(toRemoteNode);
  }

  async ensureRootFolder(path: string): Promise<string> {
    const s = await this.getStorage();
    let parent = s.root;
    for (const seg of path.split("/").filter(Boolean)) {
      const existing = (parent.children ?? []).find((c) => c.directory && c.name === seg);
      parent = existing ?? (await parent.mkdir!(seg));
    }
    return parent.nodeId;
  }

  async getOrCreateFolder(name: string, parentId: string): Promise<string> {
    const parent = await this.node(parentId);
    const existing = (parent.children ?? []).find((c) => c.directory && c.name === name);
    if (existing) return existing.nodeId;
    const created = await parent.mkdir!(name);
    return created.nodeId;
  }

  async uploadFile(parentId: string, name: string, data: ArrayBuffer, existingId?: string): Promise<RemoteNode> {
    const parent = await this.node(parentId);
    const file = await parent.upload!(name, new Uint8Array(data)).complete;
    // The new node is uploaded before the old is deleted, so a delete failure can briefly
    // leave two same-named siblings on MEGA. No retry in v1 — the next sync resolves it.
    if (existingId) await this.deleteFile(existingId);
    return toRemoteNode(file);
  }

  async downloadFile(fileId: string): Promise<ArrayBuffer> {
    const n = await this.node(fileId);
    const buf = await n.downloadBuffer!();
    if (buf instanceof Uint8Array) {
      return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
    }
    return buf;
  }

  async deleteFile(fileId: string): Promise<void> {
    const n = await this.node(fileId);
    await n.delete!(true);
  }
}
