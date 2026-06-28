import { SyncEngine, WriteAdapterLike, EngineDeps } from "./engine";
import { IgnoreFilter } from "../ignore";
import { Manifest } from "./types";
import { RemoteNode } from "../mega/storageProvider";

// In-memory local vault.
function memAdapter(initial: Record<string, string> = {}): WriteAdapterLike & { dump: () => Record<string, string> } {
  const store = new Map<string, string>(Object.entries(initial));
  return {
    async list(dir: string) {
      const files: string[] = []; const folders = new Set<string>();
      for (const key of store.keys()) {
        const rel = dir === "" ? key : key.startsWith(dir + "/") ? key.slice(dir.length + 1) : null;
        if (rel === null) continue;
        const slash = rel.indexOf("/");
        if (slash === -1) files.push(key);
        else folders.add((dir === "" ? "" : dir + "/") + rel.slice(0, slash));
      }
      return { files, folders: [...folders] };
    },
    async readBinary(p: string) { return new TextEncoder().encode(store.get(p) ?? "").buffer; },
    async stat(p: string) { return store.has(p) ? { mtime: 1000, size: 1 } : null; },
    async writeBinary(p: string, d: ArrayBuffer) { store.set(p, new TextDecoder().decode(d)); },
    async remove(p: string) { store.delete(p); },
    async mkdir(_p: string) {},
    async exists(p: string) { return store.has(p); },
    dump: () => Object.fromEntries(store),
  };
}

// Fake StorageProvider backed by a map of path -> { nodeId, content, mtime }.
function fakeClient(remote: Record<string, { nodeId: string; content: string; mtime: number }>) {
  const calls = { uploads: 0, downloads: 0, deletes: 0 };
  let seq = 0;
  const client: any = {
    async ensureRootFolder() { return "root"; },
    async listChildren(id: string): Promise<RemoteNode[]> {
      if (id !== "root") return [];
      return Object.entries(remote).map(([path, v]) => ({
        id: v.nodeId, name: path, size: v.content.length, mtime: v.mtime, isFolder: false,
      }));
    },
    async getOrCreateFolder() { return "folder"; },
    async downloadFile(nodeId: string) {
      const entry = Object.values(remote).find((v) => v.nodeId === nodeId)!;
      return new TextEncoder().encode(entry.content).buffer;
    },
    async uploadFile(_parent: string, name: string, data: ArrayBuffer, existingId?: string): Promise<RemoteNode> {
      calls.uploads++;
      if (existingId) calls.deletes++;
      const nodeId = "rid:" + name + ":" + seq++;
      remote[name] = { nodeId, content: new TextDecoder().decode(data), mtime: 2000 };
      return { id: nodeId, name, size: remote[name].content.length, mtime: 2000, isFolder: false };
    },
    async deleteFile(nodeId: string) {
      calls.deletes++;
      const path = Object.keys(remote).find((p) => remote[p].nodeId === nodeId);
      if (path) delete remote[path];
    },
  };
  return { client, calls, remote };
}

function deps(adapter: WriteAdapterLike, client: any, manifestRef: { m: Manifest }, ignore?: IgnoreFilter): EngineDeps {
  return {
    adapter, client, ignore: ignore ?? new IgnoreFilter([]), rootName: "Obsidian/Vault",
    loadManifest: () => manifestRef.m,
    saveManifest: async (m) => { manifestRef.m = m; },
  };
}

describe("SyncEngine", () => {
  test("uploads a new local file to remote", async () => {
    const adapter = memAdapter({ "a.md": "hello" });
    const { client, calls } = fakeClient({});
    const ref = { m: {} as Manifest };
    const res = await new SyncEngine(deps(adapter, client, ref)).sync();
    expect(calls.uploads).toBe(1);
    expect(res.uploaded).toBe(1);
    expect(ref.m["a.md"].md5).toBe(require("spark-md5").ArrayBuffer.hash(new TextEncoder().encode("hello").buffer));
  });

  test("downloads a new remote file to local", async () => {
    const adapter = memAdapter({});
    const { client } = fakeClient({ "b.md": { nodeId: "rid:b", content: "remote!", mtime: 1500 } });
    const ref = { m: {} as Manifest };
    const res = await new SyncEngine(deps(adapter, client, ref)).sync();
    expect(res.downloaded).toBe(1);
    expect(adapter.dump()["b.md"]).toBe("remote!");
  });

  test("propagates a local deletion to remote", async () => {
    const adapter = memAdapter({});
    const { client, calls, remote } = fakeClient({ "c.md": { nodeId: "rid:c", content: "x", mtime: 1500 } });
    const md5x = require("spark-md5").ArrayBuffer.hash(new TextEncoder().encode("x").buffer);
    const ref = { m: { "c.md": { md5: md5x, nodeId: "rid:c", size: 1 } } as Manifest };
    const res = await new SyncEngine(deps(adapter, client, ref)).sync();
    expect(calls.deletes).toBe(1);
    expect(res.deletedRemote).toBe(1);
    expect(remote["c.md"]).toBeUndefined();
  });

  test("single-flight: concurrent sync returns skipped", async () => {
    const adapter = memAdapter({ "a.md": "hello" });
    const { client } = fakeClient({});
    const ref = { m: {} as Manifest };
    const engine = new SyncEngine(deps(adapter, client, ref));
    const [r1, r2] = await Promise.all([engine.sync(), engine.sync()]);
    expect([r1.skipped, r2.skipped].filter(Boolean).length).toBe(1);
  });

  test("ignored files are excluded from diff — no action for a newly-ignored remote file", async () => {
    const md5Secret = require("spark-md5").ArrayBuffer.hash(new TextEncoder().encode("top secret").buffer);
    const adapter = memAdapter({});
    const { client, calls, remote } = fakeClient({ "secret.md": { nodeId: "rid:s", content: "top secret", mtime: 1500 } });
    const ref = { m: { "secret.md": { md5: md5Secret, nodeId: "rid:s", size: 10 } } as Manifest };
    const res = await new SyncEngine(deps(adapter, client, ref, new IgnoreFilter(["secret.md"]))).sync();
    expect(calls.deletes).toBe(0);
    expect(res.uploaded).toBe(0);
    expect(res.downloaded).toBe(0);
    expect(res.deletedRemote).toBe(0);
    expect(remote["secret.md"]).toBeDefined();
  });
});
