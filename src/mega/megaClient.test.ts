// src/mega/megaClient.test.ts
import { MegaClient } from "./megaClient";

// Build a fake MEGA node tree. Folders have children[]; files have size/timestamp.
function fakeStorage() {
  const calls = { uploads: 0, deletes: 0, mkdirs: 0 };
  const files: Record<string, any> = {};

  function node(props: any) {
    const n = { children: [] as any[], ...props };
    files[n.nodeId] = n;
    return n;
  }
  function mkChild(parent: any, props: any) {
    const n = node(props);
    parent.children.push(n);
    return n;
  }

  // Shared helper: attach mkdir/upload to any folder node, including ones
  // created at runtime, so multi-level mkdir chains work correctly.
  function makeFolder(f: any) {
    f.mkdir = async (name: string) => {
      calls.mkdirs++;
      const child = mkChild(f, { nodeId: "n-new-" + name, name, directory: true });
      makeFolder(child); // ensure the new folder can also mkdir/upload
      return child;
    };
    f.upload = (name: string, _data: any) => ({
      complete: (async () => {
        calls.uploads++;
        return mkChild(f, {
          nodeId: "n-up-" + name, name, directory: false, size: 3, timestamp: 1800,
          downloadBuffer: async () => new TextEncoder().encode("new").buffer,
          delete: async () => { calls.deletes++; },
        });
      })(),
    });
  }

  const root = node({ nodeId: "root", name: "ROOT", directory: true });
  const sub = mkChild(root, { nodeId: "n-sub", name: "Vault", directory: true });
  mkChild(sub, {
    nodeId: "n-a", name: "a.md", directory: false, size: 5, timestamp: 1700,
    downloadBuffer: async () => new TextEncoder().encode("hello").buffer,
    delete: async () => { calls.deletes++; },
  });
  // File whose downloadBuffer returns a plain Uint8Array (not ArrayBuffer),
  // exercising the Uint8Array branch in MegaClient.downloadFile.
  // Placed under root (not sub) so it does not appear in listChildren("n-sub").
  mkChild(root, {
    nodeId: "n-b", name: "b-uint8.md", directory: false, size: 5, timestamp: 1700,
    downloadBuffer: async () => new TextEncoder().encode("world"),
    delete: async () => { calls.deletes++; },
  });

  // Attach megajs-ish methods to all pre-existing folder nodes.
  for (const f of Object.values(files)) {
    if ((f as any).directory) {
      makeFolder(f);
    }
  }

  const storage: any = { root, files };
  return { storage, calls };
}

const client = (storage: any) => new MegaClient(async () => storage);

describe("MegaClient", () => {
  test("listChildren maps nodes to RemoteNode", async () => {
    const { storage } = fakeStorage();
    const out = await client(storage).listChildren("n-sub");
    expect(out).toEqual([
      { id: "n-a", name: "a.md", size: 5, mtime: 1700 * 1000, isFolder: false },
    ]);
  });

  test("ensureRootFolder resolves existing path to leaf nodeId", async () => {
    const { storage } = fakeStorage();
    expect(await client(storage).ensureRootFolder("Vault")).toBe("n-sub");
  });

  test("ensureRootFolder creates missing segments", async () => {
    const { storage, calls } = fakeStorage();
    const id = await client(storage).ensureRootFolder("Vault/Sub");
    expect(id).toBe("n-new-Sub");
    expect(calls.mkdirs).toBe(1);
  });

  test("getOrCreateFolder returns existing folder id", async () => {
    const { storage, calls } = fakeStorage();
    expect(await client(storage).getOrCreateFolder("Vault", "root")).toBe("n-sub");
    expect(calls.mkdirs).toBe(0);
  });

  test("uploadFile creates a new node and returns it", async () => {
    const { storage, calls } = fakeStorage();
    const out = await client(storage).uploadFile("n-sub", "b.md", new TextEncoder().encode("new").buffer);
    expect(out).toEqual({ id: "n-up-b.md", name: "b.md", size: 3, mtime: 1800 * 1000, isFolder: false });
    expect(calls.uploads).toBe(1);
    expect(calls.deletes).toBe(0);
  });

  test("uploadFile with existingId deletes the old node afterward", async () => {
    const { storage, calls } = fakeStorage();
    await client(storage).uploadFile("n-sub", "a.md", new TextEncoder().encode("new").buffer, "n-a");
    expect(calls.uploads).toBe(1);
    expect(calls.deletes).toBe(1);
  });

  test("downloadFile returns the node's bytes", async () => {
    const { storage } = fakeStorage();
    const buf = await client(storage).downloadFile("n-a");
    expect(new TextDecoder().decode(buf)).toBe("hello");
  });

  test("deleteFile deletes the node", async () => {
    const { storage, calls } = fakeStorage();
    await client(storage).deleteFile("n-a");
    expect(calls.deletes).toBe(1);
  });

  // Finding 1: downloadFile Uint8Array branch
  test("downloadFile converts Uint8Array to ArrayBuffer correctly", async () => {
    const { storage } = fakeStorage();
    const buf = await client(storage).downloadFile("n-b");
    expect(new TextDecoder().decode(buf)).toBe("world");
  });

  // Finding 2: getOrCreateFolder create-path
  test("getOrCreateFolder creates a new folder when name is absent", async () => {
    const { storage, calls } = fakeStorage();
    const id = await client(storage).getOrCreateFolder("NewFolder", "n-sub");
    expect(id).toBe("n-new-NewFolder");
    expect(calls.mkdirs).toBe(1);
  });

  // Finding 3: ensureRootFolder multi-level all-missing path
  test("ensureRootFolder creates all missing segments recursively", async () => {
    const { storage, calls } = fakeStorage();
    const id = await client(storage).ensureRootFolder("Brand/New");
    expect(id).toBe("n-new-New");
    expect(calls.mkdirs).toBe(2);
  });
});
