import { StorageProvider, RemoteNode } from "../mega/storageProvider";
import { RemoteEntry } from "./types";

export interface RemoteScan {
  files: Map<string, RemoteEntry>;
  folderIds: Map<string, string>;
}

export async function scanRemote(
  provider: Pick<StorageProvider, "listChildren">,
  rootId: string
): Promise<RemoteScan> {
  const files = new Map<string, RemoteEntry>();
  const folderIds = new Map<string, string>();
  folderIds.set("", rootId);
  await walk(rootId, "");
  return { files, folderIds };

  async function walk(folderId: string, prefix: string) {
    const children: RemoteNode[] = await provider.listChildren(folderId);
    for (const c of children) {
      const path = prefix ? `${prefix}/${c.name}` : c.name;
      if (c.isFolder) {
        folderIds.set(path, c.id);
        await walk(c.id, path);
      } else {
        files.set(path, { path, nodeId: c.id, size: c.size, mtime: c.mtime });
      }
    }
  }
}
