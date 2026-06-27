import { SyncEngine, WriteAdapterLike, EngineDeps } from "./engine";
import { IgnoreFilter } from "../ignore";
import { Manifest } from "./types";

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

// Fake DriveClient backed by a map of path -> { id, content, mtime }.
function fakeClient(remote: Record<string, { content: string; mtime: number }>) {
  const md5 = (s: string) => require("spark-md5").ArrayBuffer.hash(new TextEncoder().encode(s).buffer);
  const calls = { uploads: 0, downloads: 0, deletes: 0 };
  const client: any = {
    async ensureRootFolder() { return "root"; },
    async listChildren(id: string) {
      if (id !== "root") return [];
      return Object.entries(remote).map(([path, v]) => ({
        id: "rid:" + path, name: path, mimeType: "text/markdown",
        md5Checksum: md5(v.content), modifiedTime: new Date(v.mtime).toISOString(),
      }));
    },
    async getOrCreateFolder() { return "folder"; },
    async downloadFile(fileId: string) {
      const path = fileId.replace("rid:", "");
      return new TextEncoder().encode(remote[path].content).buffer;
    },
    async uploadFile(_parent: string, name: string, data: ArrayBuffer) {
      calls.uploads++;
      remote[name] = { content: new TextDecoder().decode(data), mtime: 2000 };
      return { id: "rid:" + name, name, mimeType: "text/markdown", md5Checksum: md5(remote[name].content), modifiedTime: new Date(2000).toISOString() };
    },
    async deleteFile(fileId: string) { calls.deletes++; delete remote[fileId.replace("rid:", "")]; },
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
    const { client } = fakeClient({ "b.md": { content: "remote!", mtime: 1500 } });
    const ref = { m: {} as Manifest };
    const res = await new SyncEngine(deps(adapter, client, ref)).sync();
    expect(res.downloaded).toBe(1);
    expect(adapter.dump()["b.md"]).toBe("remote!");
  });

  test("propagates a local deletion to remote", async () => {
    const adapter = memAdapter({}); // file gone locally
    const { client, calls, remote } = fakeClient({ "c.md": { content: "x", mtime: 1500 } });
    const md5x = require("spark-md5").ArrayBuffer.hash(new TextEncoder().encode("x").buffer);
    const ref = { m: { "c.md": { md5: md5x, driveFileId: "rid:c.md" } } as Manifest };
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
    // Scenario: "secret.md" was previously synced (present in manifest + remote),
    // but the user has now added it to ignore patterns. Without the fix, diff would
    // see local-absent / remote-present / base-present → deleteRemote.
    // With the fix, it must produce NO action and must not touch Drive.
    const md5Secret = require("spark-md5").ArrayBuffer.hash(new TextEncoder().encode("top secret").buffer);
    const adapter = memAdapter({}); // secret.md absent locally (ignored by scanLocal)
    const { client, calls, remote } = fakeClient({ "secret.md": { content: "top secret", mtime: 1500 } });
    const ref = { m: { "secret.md": { md5: md5Secret, driveFileId: "rid:secret.md" } } as Manifest };
    const res = await new SyncEngine(deps(adapter, client, ref, new IgnoreFilter(["secret.md"]))).sync();
    expect(calls.deletes).toBe(0);          // Drive must NOT be touched
    expect(res.deletedRemote).toBe(0);
    expect(res.uploaded).toBe(0);
    expect(res.downloaded).toBe(0);
    expect(remote["secret.md"]).toBeDefined(); // file still on Drive
  });
});
