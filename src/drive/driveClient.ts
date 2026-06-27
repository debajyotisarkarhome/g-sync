import { requestUrl } from "obsidian";

const API = "https://www.googleapis.com/drive/v3";
const UPLOAD = "https://www.googleapis.com/upload/drive/v3";
const FOLDER_MIME = "application/vnd.google-apps.folder";
const FIELDS = "id,name,mimeType,md5Checksum,modifiedTime,parents";

export interface DriveFile {
  id: string; name: string; mimeType: string;
  md5Checksum?: string; modifiedTime: string; parents?: string[];
}

export class DriveClient {
  constructor(private getToken: () => Promise<string>) {}

  private async authHeaders(extra: Record<string, string> = {}) {
    return { Authorization: `Bearer ${await this.getToken()}`, ...extra };
  }

  async listChildren(folderId: string): Promise<DriveFile[]> {
    const out: DriveFile[] = [];
    let pageToken: string | undefined;
    do {
      const q = encodeURIComponent(`'${folderId}' in parents and trashed=false`);
      // pre-encode '+' style to make query assertion stable across encoders:
      const url =
        `${API}/files?q=${q.replace(/%20/g, "+")}` +
        `&fields=${encodeURIComponent(`files(${FIELDS}),nextPageToken`)}` +
        `&pageSize=1000&spaces=drive` +
        (pageToken ? `&pageToken=${pageToken}` : "");
      const res = await requestUrl({ url, method: "GET", headers: await this.authHeaders() });
      out.push(...(res.json.files ?? []));
      pageToken = res.json.nextPageToken;
    } while (pageToken);
    return out;
  }

  async getOrCreateFolder(name: string, parentId: string): Promise<string> {
    const q = encodeURIComponent(
      `name='${name.replace(/'/g, "\\'")}' and '${parentId}' in parents and mimeType='${FOLDER_MIME}' and trashed=false`
    );
    const url = `${API}/files?q=${q}&fields=${encodeURIComponent(`files(${FIELDS})`)}`;
    const res = await requestUrl({ url, method: "GET", headers: await this.authHeaders() });
    const found: DriveFile[] = res.json.files ?? [];
    if (found.length > 0) return found[0].id;

    const create = await requestUrl({
      url: `${API}/files?fields=id`,
      method: "POST",
      headers: await this.authHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ name, mimeType: FOLDER_MIME, parents: [parentId] }),
    });
    return create.json.id;
  }

  async ensureRootFolder(rootName: string): Promise<string> {
    // rootName may be a path like "Obsidian/MyVault"; create each segment under root.
    let parent = "root";
    for (const seg of rootName.split("/").filter(Boolean)) {
      parent = await this.getOrCreateFolder(seg, parent);
    }
    return parent;
  }

  async downloadFile(fileId: string): Promise<ArrayBuffer> {
    const res = await requestUrl({
      url: `${API}/files/${fileId}?alt=media`,
      method: "GET",
      headers: await this.authHeaders(),
    });
    return res.arrayBuffer;
  }

  async uploadFile(parentId: string, name: string, data: ArrayBuffer, existingFileId?: string): Promise<DriveFile> {
    // Random per-upload boundary so binary attachments cannot collide with a fixed delimiter.
    const boundary = `gsync-${crypto.randomUUID().replace(/-/g, "")}`;
    const meta = existingFileId ? {} : { name, parents: [parentId] };
    const enc = new TextEncoder();
    const head = enc.encode(
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n` +
        JSON.stringify(meta) +
        `\r\n--${boundary}\r\nContent-Type: application/octet-stream\r\n\r\n`
    );
    const tail = enc.encode(`\r\n--${boundary}--`);
    const body = new Uint8Array(head.length + data.byteLength + tail.length);
    body.set(head, 0);
    body.set(new Uint8Array(data), head.length);
    body.set(tail, head.length + data.byteLength);

    const url = existingFileId
      ? `${UPLOAD}/files/${existingFileId}?uploadType=multipart&fields=${FIELDS}`
      : `${UPLOAD}/files?uploadType=multipart&fields=${FIELDS}`;
    const res = await requestUrl({
      url,
      method: existingFileId ? "PATCH" : "POST",
      headers: await this.authHeaders({ "Content-Type": `multipart/related; boundary=${boundary}` }),
      body: body.buffer,
    });
    return res.json;
  }

  async deleteFile(fileId: string): Promise<void> {
    await requestUrl({
      url: `${API}/files/${fileId}`,
      method: "DELETE",
      headers: await this.authHeaders(),
    });
  }
}
