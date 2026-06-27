import { DriveClient, DriveFile } from "../drive/driveClient";
import { RemoteEntry } from "./types";

const FOLDER_MIME = "application/vnd.google-apps.folder";

export interface RemoteScan {
  files: Map<string, RemoteEntry>;
  folderIds: Map<string, string>;
}

export async function scanRemote(
  client: Pick<DriveClient, "listChildren">,
  rootId: string
): Promise<RemoteScan> {
  const files = new Map<string, RemoteEntry>();
  const folderIds = new Map<string, string>();
  folderIds.set("", rootId);
  await walk(rootId, "");
  return { files, folderIds };

  async function walk(folderId: string, prefix: string) {
    const children: DriveFile[] = await client.listChildren(folderId);
    for (const c of children) {
      const path = prefix ? `${prefix}/${c.name}` : c.name;
      if (c.mimeType === FOLDER_MIME) {
        folderIds.set(path, c.id);
        await walk(c.id, path);
      } else {
        files.set(path, {
          path,
          fileId: c.id,
          md5: c.md5Checksum ?? "",
          mtime: Date.parse(c.modifiedTime),
        });
      }
    }
  }
}
