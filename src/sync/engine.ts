import { diff } from "./diff";
import { applyActionToManifest } from "./manifest";
import { scanLocal, VaultAdapterLike, md5Of } from "./localScanner";
import { scanRemote } from "./remoteScanner";
import { StorageProvider } from "../mega/storageProvider";
import { IgnoreFilter } from "../ignore";
import { Action, LocalEntry, Manifest } from "./types";

export interface WriteAdapterLike extends VaultAdapterLike {
  writeBinary(path: string, data: ArrayBuffer): Promise<void>;
  remove(path: string): Promise<void>;
  mkdir(path: string): Promise<void>;
  exists(path: string): Promise<boolean>;
}

export interface EngineDeps {
  adapter: WriteAdapterLike;
  client: StorageProvider;
  ignore: IgnoreFilter;
  rootName: string;
  loadManifest: () => Manifest;
  saveManifest: (m: Manifest) => Promise<void>;
  log?: (msg: string) => void;
}

export interface SyncResult {
  uploaded: number; downloaded: number;
  deletedLocal: number; deletedRemote: number; skipped: boolean;
}

export class SyncEngine {
  private running = false;
  constructor(private deps: EngineDeps) {}

  get isRunning() { return this.running; }

  async sync(): Promise<SyncResult> {
    const empty: SyncResult = { uploaded: 0, downloaded: 0, deletedLocal: 0, deletedRemote: 0, skipped: false };
    if (this.running) return { ...empty, skipped: true };
    this.running = true;
    try {
      return await this.run(empty);
    } finally {
      this.running = false;
    }
  }

  private async run(res: SyncResult): Promise<SyncResult> {
    const { adapter, client, ignore, rootName, loadManifest, saveManifest, log } = this.deps;
    const rootId = await client.ensureRootFolder(rootName);

    const local = await scanLocal(adapter, ignore);
    const remote = await scanRemote(client, rootId);
    let manifest = loadManifest();

    const actions = diff(local, this.dropIgnored(remote.files), this.dropIgnoredManifest(manifest));
    log?.(`g-sync: ${actions.length} change(s) to apply`);

    const folderIds = remote.folderIds; // mutated as we create folders

    for (const action of actions) {
      const applied = await this.apply(action, local, remote.files, folderIds, rootId);
      manifest = applyActionToManifest(manifest, action, local, remote.files, applied.nodeId, applied.md5);
      await saveManifest(manifest); // persist after EACH action -> resumable
      this.tally(res, action);
    }
    return res;
  }

  private tally(res: SyncResult, a: Action) {
    if (a.type === "upload") res.uploaded++;
    else if (a.type === "download") res.downloaded++;
    else if (a.type === "deleteLocal") res.deletedLocal++;
    else if (a.type === "deleteRemote") res.deletedRemote++;
  }

  /** Remove all entries whose path matches the active ignore filter. */
  private dropIgnored<V>(map: Map<string, V>): Map<string, V> {
    const out = new Map<string, V>();
    for (const [p, v] of map) {
      if (!this.deps.ignore.shouldIgnore(p)) out.set(p, v);
    }
    return out;
  }

  private dropIgnoredManifest(m: Manifest): Manifest {
    const out: Manifest = {};
    for (const p of Object.keys(m)) {
      if (!this.deps.ignore.shouldIgnore(p)) out[p] = m[p];
    }
    return out;
  }

  private async apply(
    action: Action,
    local: Map<string, LocalEntry>,
    remote: Map<string, { nodeId: string }>,
    folderIds: Map<string, string>,
    rootId: string
  ): Promise<{ nodeId?: string; md5?: string }> {
    const { adapter, client } = this.deps;
    const { path } = action;
    switch (action.type) {
      case "upload": {
        const data = await adapter.readBinary(path);
        const parentId = await this.ensureRemoteFolder(parentDir(path), folderIds, rootId);
        const existingId = remote.get(path)?.nodeId;
        const file = await client.uploadFile(parentId, baseName(path), data, existingId);
        return { nodeId: file.id };
      }
      case "download": {
        const r = remote.get(path)!;
        const data = await client.downloadFile(r.nodeId);
        await this.ensureLocalFolder(parentDir(path));
        await adapter.writeBinary(path, data);
        return { md5: md5Of(data) };
      }
      case "deleteLocal": {
        if (await adapter.exists(path)) await adapter.remove(path);
        return {};
      }
      case "deleteRemote": {
        const r = remote.get(path);
        if (r) await client.deleteFile(r.nodeId);
        return {};
      }
    }
  }

  private async ensureRemoteFolder(dir: string, folderIds: Map<string, string>, rootId: string): Promise<string> {
    if (dir === "") return rootId;
    const cached = folderIds.get(dir);
    if (cached) return cached;
    const parentId = await this.ensureRemoteFolder(parentDir(dir), folderIds, rootId);
    const id = await this.deps.client.getOrCreateFolder(baseName(dir), parentId);
    folderIds.set(dir, id);
    return id;
  }

  private async ensureLocalFolder(dir: string): Promise<void> {
    if (dir === "") return;
    if (!(await this.deps.adapter.exists(dir))) {
      await this.ensureLocalFolder(parentDir(dir));
      await this.deps.adapter.mkdir(dir);
    }
  }
}

function parentDir(path: string): string {
  const i = path.lastIndexOf("/");
  return i === -1 ? "" : path.slice(0, i);
}
function baseName(path: string): string {
  const i = path.lastIndexOf("/");
  return i === -1 ? path : path.slice(i + 1);
}
