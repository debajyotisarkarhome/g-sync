# MEGA Conversion Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace g-sync's Google Drive + OAuth backend with MEGA (email/password login via `megajs`), preserving the sync engine, ignore filtering, and manifest resumability.

**Architecture:** Introduce a `StorageProvider` interface that the engine and remote scanner depend on; implement it once with `MegaClient` (wrapping a logged-in `megajs` `Storage`). Re-anchor the diff's remote-change detection on MEGA `nodeId` (no content hash exists). Delete all Drive/OAuth code.

**Tech Stack:** TypeScript, Obsidian plugin API, esbuild, Jest/ts-jest, `megajs`, `spark-md5`.

## Global Constraints

- **Library:** `megajs` (MEGA JS SDK). Login is `new Storage({ email, password })`; await `storage.ready`.
- **No remote content hash:** never compare a remote MD5. Remote change = `nodeId` differs from the manifest snapshot (`size` is a backstop).
- **MEGA replace semantics:** a file is never edited in place. "Replace" = upload a new node, then delete the old node. Every remote write yields a new `nodeId`.
- **Credentials:** `email` + `password` stored in `data.json`; auto-login lazily. No session-token resumption.
- **md5 source:** `md5Of(ArrayBuffer)` from `src/sync/localScanner.ts` (uses `spark-md5`). Reuse it; do not add a hashing dependency.
- **Naming:** user-facing copy says "MEGA", not "Google Drive".
- **Per-task test gate:** `npm test` (Jest) must be green at the end of every task. `npm run build` (full `tsc -noEmit`) is expected to be RED mid-refactor (Tasks 5–7) because `main.ts`/`settings.ts` still reference removed types; it must be green again at the end of Task 9. Each task states its exact gate.

---

## File Structure

**New:**
- `src/mega/storageProvider.ts` — `RemoteNode` + `StorageProvider` interface
- `src/mega/megaClient.ts` — `MegaClient implements StorageProvider`
- `src/mega/megaClient.test.ts`
- `src/mega/megaSession.ts` — lazy login, caches `Storage`
- `src/mega/megaSession.test.ts`

**Modified:**
- `src/sync/types.ts`, `src/sync/diff.ts`, `src/sync/manifest.ts`, `src/sync/localScanner.ts`, `src/sync/remoteScanner.ts`, `src/sync/engine.ts` (+ their tests)
- `src/settings.ts`, `src/main.ts`, `src/ui/settingsTab.ts`
- `package.json`, `README.md`

**Deleted:**
- `src/drive/` (driveClient.ts + test), `src/auth/pkce.ts` (+ test), `src/auth/googleAuth.ts` (+ test), `callback/index.html`

---

### Task 1: megajs bundling spike (risk gate)

Verify `megajs` installs, bundles through esbuild, and the plugin still builds. If it cannot bundle, STOP and report — the conversion is blocked.

**Files:**
- Modify: `package.json` (dependencies)
- Temp-modify then revert: `src/main.ts`

- [ ] **Step 1: Install megajs**

Run: `npm install megajs`
Expected: adds `megajs` to `dependencies`, updates `package-lock.json`, exits 0.

- [ ] **Step 2: Add a temporary import to force bundling**

At the very top of `src/main.ts`, add:

```ts
import { Storage as MegaStorage } from "megajs";
// TEMP bundling probe — remove in Step 4
void MegaStorage;
```

- [ ] **Step 3: Build and confirm it bundles**

Run: `npm run build`
Expected: `tsc` clean (current code already compiles) and esbuild writes `main.js` with no "Could not resolve" errors for `megajs` or its transitive deps. If esbuild reports unresolved Node builtins, note them — they are `external` already via `builtin-modules`; a hard failure here is the blocker.

- [ ] **Step 4: Revert the temporary import**

Remove the two TEMP lines from `src/main.ts`. Run `npm run build` again; expect clean.

- [ ] **Step 5: Manual checkpoint (human)**

Copy `main.js`, `manifest.json`, `styles.css` into a throwaway vault's `.obsidian/plugins/g-sync/` and enable the plugin. Confirm Obsidian loads it without a console error mentioning `megajs`/`crypto`. Record the result in the task report. (If it fails to load, STOP.)

- [ ] **Step 6: Commit**

```bash
git add package.json package-lock.json
git commit -m "build: add megajs dependency and verify it bundles for Obsidian"
```

**Gate:** `npm run build` clean; manual load OK.

---

### Task 2: StorageProvider interface

Define the abstraction the engine and scanner will depend on. Pure types — compiles in isolation.

**Files:**
- Create: `src/mega/storageProvider.ts`

**Interfaces:**
- Produces: `RemoteNode { id: string; name: string; size: number; mtime: number; isFolder: boolean }` and the `StorageProvider` interface (see below).

- [ ] **Step 1: Create the interface file**

```ts
// src/mega/storageProvider.ts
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
```

- [ ] **Step 2: Typecheck**

Run: `npx tsc -noEmit -skipLibCheck`
Expected: no new errors from this file.

- [ ] **Step 3: Commit**

```bash
git add src/mega/storageProvider.ts
git commit -m "feat: add StorageProvider interface and RemoteNode"
```

**Gate:** `npm test` green (no tests changed).

---

### Task 3: MegaClient

Implement `StorageProvider` over `megajs`. Unit-tested against a fake `Storage` (no network).

**Files:**
- Create: `src/mega/megaClient.ts`
- Test: `src/mega/megaClient.test.ts`

**Interfaces:**
- Consumes: `StorageProvider`, `RemoteNode` (Task 2). A `getStorage: () => Promise<MegaStorageLike>` injected via constructor.
- Produces: `class MegaClient implements StorageProvider`; `MegaStorageLike` / `MegaNodeLike` structural types describing the bits of `megajs` we touch.

- [ ] **Step 1: Write the failing test**

```ts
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

  const root = node({ nodeId: "root", name: "ROOT", directory: true });
  const sub = mkChild(root, { nodeId: "n-sub", name: "Vault", directory: true });
  mkChild(sub, {
    nodeId: "n-a", name: "a.md", directory: false, size: 5, timestamp: 1700,
    downloadBuffer: async () => new TextEncoder().encode("hello").buffer,
    delete: async () => { calls.deletes++; },
  });

  // megajs-ish methods on folder nodes:
  for (const f of Object.values(files)) {
    if ((f as any).directory) {
      (f as any).mkdir = async (name: string) => {
        calls.mkdirs++;
        return mkChild(f, { nodeId: "n-new-" + name, name, directory: true });
      };
      (f as any).upload = (name: string, _data: any) => ({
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
});
```

- [ ] **Step 2: Run the test, verify it fails**

Run: `npm test -- megaClient`
Expected: FAIL — `Cannot find module './megaClient'`.

- [ ] **Step 3: Implement MegaClient**

```ts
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
    if (existingId) await this.deleteFile(existingId);
    return toRemoteNode(file);
  }

  async downloadFile(fileId: string): Promise<ArrayBuffer> {
    const n = await this.node(fileId);
    const buf = await n.downloadBuffer!();
    return buf instanceof Uint8Array ? buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) : buf;
  }

  async deleteFile(fileId: string): Promise<void> {
    const n = await this.node(fileId);
    await n.delete!(true);
  }
}
```

- [ ] **Step 4: Run the test, verify it passes**

Run: `npm test -- megaClient`
Expected: PASS (8 tests).

- [ ] **Step 5: Commit**

```bash
git add src/mega/megaClient.ts src/mega/megaClient.test.ts
git commit -m "feat: implement MegaClient over megajs (StorageProvider)"
```

**Gate:** `npm test` green.

> Integration note for the executor: the fake mirrors the megajs shapes documented for v1 (`folder.upload(name,data).complete`, `file.downloadBuffer()`, `folder.mkdir(name)`, `file.delete(true)`, `storage.files`, `node.children`, `node.timestamp` in seconds). If the installed megajs version differs, adjust `MegaNodeLike`/`MegaClient` to match and keep the tests green; the manual E2E in Task 10 is where real megajs behavior is confirmed.

---

### Task 4: MegaSession

Lazy login that caches a ready `Storage`, dedupes concurrent logins, and can be reset when credentials change.

**Files:**
- Create: `src/mega/megaSession.ts`
- Test: `src/mega/megaSession.test.ts`

**Interfaces:**
- Consumes: a `login: (email, password) => Promise<MegaStorageLike>` injected for testability (production binding wraps `megajs`'s `Storage`); a `getCreds: () => { email: string; password: string }`.
- Produces: `class MegaSession` with `getStorage(): Promise<MegaStorageLike>`, `reset(): void`, `hasCreds(): boolean`.

- [ ] **Step 1: Write the failing test**

```ts
// src/mega/megaSession.test.ts
import { MegaSession } from "./megaSession";

describe("MegaSession", () => {
  test("logs in once and caches storage", async () => {
    let logins = 0;
    const session = new MegaSession(
      () => ({ email: "e", password: "p" }),
      async () => { logins++; return { root: {} as any, files: {} }; }
    );
    const a = await session.getStorage();
    const b = await session.getStorage();
    expect(a).toBe(b);
    expect(logins).toBe(1);
  });

  test("concurrent getStorage logs in once", async () => {
    let logins = 0;
    const session = new MegaSession(
      () => ({ email: "e", password: "p" }),
      async () => { logins++; return { root: {} as any, files: {} }; }
    );
    await Promise.all([session.getStorage(), session.getStorage()]);
    expect(logins).toBe(1);
  });

  test("reset forces a fresh login", async () => {
    let logins = 0;
    const session = new MegaSession(
      () => ({ email: "e", password: "p" }),
      async () => { logins++; return { root: {} as any, files: {} }; }
    );
    await session.getStorage();
    session.reset();
    await session.getStorage();
    expect(logins).toBe(2);
  });

  test("getStorage throws when credentials are missing", async () => {
    const session = new MegaSession(
      () => ({ email: "", password: "" }),
      async () => ({ root: {} as any, files: {} })
    );
    await expect(session.getStorage()).rejects.toThrow(/credential/i);
  });

  test("hasCreds reflects credential presence", () => {
    const withCreds = new MegaSession(() => ({ email: "e", password: "p" }), async () => ({ root: {} as any, files: {} }));
    const without = new MegaSession(() => ({ email: "", password: "p" }), async () => ({ root: {} as any, files: {} }));
    expect(withCreds.hasCreds()).toBe(true);
    expect(without.hasCreds()).toBe(false);
  });
});
```

- [ ] **Step 2: Run the test, verify it fails**

Run: `npm test -- megaSession`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement MegaSession**

```ts
// src/mega/megaSession.ts
import { MegaStorageLike } from "./megaClient";

export type LoginFn = (email: string, password: string) => Promise<MegaStorageLike>;

export class MegaSession {
  private storage: MegaStorageLike | null = null;
  private pending: Promise<MegaStorageLike> | null = null;

  constructor(
    private getCreds: () => { email: string; password: string },
    private login: LoginFn
  ) {}

  hasCreds(): boolean {
    const { email, password } = this.getCreds();
    return !!email && !!password;
  }

  reset(): void {
    this.storage = null;
    this.pending = null;
  }

  async getStorage(): Promise<MegaStorageLike> {
    if (this.storage) return this.storage;
    if (this.pending) return this.pending;
    const { email, password } = this.getCreds();
    if (!email || !password) throw new Error("MEGA credentials are not set");
    this.pending = this.login(email, password)
      .then((s) => { this.storage = s; this.pending = null; return s; })
      .catch((e) => { this.pending = null; throw e; });
    return this.pending;
  }
}
```

- [ ] **Step 4: Run the test, verify it passes**

Run: `npm test -- megaSession`
Expected: PASS (5 tests).

- [ ] **Step 5: Commit**

```bash
git add src/mega/megaSession.ts src/mega/megaSession.test.ts
git commit -m "feat: add MegaSession lazy-login wrapper"
```

**Gate:** `npm test` green.

---

### Task 5: Migrate the sync core to the new types

Atomic refactor: change shared types and update every consumer + test together so the suite stays green. (`tsc`/`npm run build` will be RED after this task because `main.ts`/`settings.ts` still use removed fields — restored in Tasks 6–9. Gate here is `npm test`.)

**Files:**
- Modify: `src/sync/types.ts`, `src/sync/diff.ts`, `src/sync/manifest.ts`, `src/sync/localScanner.ts`, `src/sync/remoteScanner.ts`, `src/sync/engine.ts`
- Modify tests: `src/sync/diff.test.ts`, `src/sync/manifest.test.ts`, `src/sync/localScanner.test.ts`, `src/sync/remoteScanner.test.ts`, `src/sync/engine.test.ts`

**Interfaces:**
- Consumes: `StorageProvider`, `RemoteNode` (Task 2).
- Produces: new `RemoteEntry`, `ManifestEntry`, `LocalEntry`; `diff()` unchanged signature; `applyActionToManifest(base, action, local, remote, newNodeId?, downloadedMd5?)`; `scanRemote(provider, rootId)`; `EngineDeps.client: StorageProvider`.

- [ ] **Step 1: Rewrite the type definitions**

```ts
// src/sync/types.ts
export interface LocalEntry { path: string; md5: string; mtime: number; size: number; }
export interface RemoteEntry { path: string; nodeId: string; size: number; mtime: number; }
export interface ManifestEntry { md5: string; nodeId: string; size: number; }
export type Manifest = Record<string, ManifestEntry>;

export type ActionType = "upload" | "download" | "deleteRemote" | "deleteLocal";
export interface Action { type: ActionType; path: string; }
```

- [ ] **Step 2: Rewrite diff.test.ts for the nodeId-anchored predicate**

```ts
// src/sync/diff.test.ts
import { diff } from "./diff";
import { LocalEntry, RemoteEntry, Manifest } from "./types";

const L = (path: string, md5: string, mtime = 0): [string, LocalEntry] => [path, { path, md5, mtime, size: 1 }];
const R = (path: string, nodeId: string, mtime = 0): [string, RemoteEntry] => [path, { path, nodeId, size: 1, mtime }];
const base = (path: string, md5: string, nodeId: string): Manifest => ({ [path]: { md5, nodeId, size: 1 } });

function run(local: [string, LocalEntry][], remote: [string, RemoteEntry][], b: Manifest) {
  return diff(new Map(local), new Map(remote), b);
}

describe("diff", () => {
  test("no changes -> no actions", () => {
    expect(run([L("a.md", "x")], [R("a.md", "n1")], base("a.md", "x", "n1"))).toEqual([]);
  });

  test("new local file -> upload", () => {
    expect(run([L("a.md", "x")], [], {})).toEqual([{ type: "upload", path: "a.md" }]);
  });

  test("new remote file -> download", () => {
    expect(run([], [R("a.md", "n1")], {})).toEqual([{ type: "download", path: "a.md" }]);
  });

  test("local changed only (md5 differs) -> upload", () => {
    expect(run([L("a.md", "new")], [R("a.md", "n1")], base("a.md", "old", "n1"))).toEqual([{ type: "upload", path: "a.md" }]);
  });

  test("remote changed only (nodeId differs) -> download", () => {
    expect(run([L("a.md", "old")], [R("a.md", "n2")], base("a.md", "old", "n1"))).toEqual([{ type: "download", path: "a.md" }]);
  });

  test("deleted locally -> deleteRemote", () => {
    expect(run([], [R("a.md", "n1")], base("a.md", "x", "n1"))).toEqual([{ type: "deleteRemote", path: "a.md" }]);
  });

  test("deleted remotely -> deleteLocal", () => {
    expect(run([L("a.md", "x")], [], base("a.md", "x", "n1"))).toEqual([{ type: "deleteLocal", path: "a.md" }]);
  });

  test("local edited while remote deleted -> upload", () => {
    expect(run([L("a.md", "new")], [], base("a.md", "old", "n1"))).toEqual([{ type: "upload", path: "a.md" }]);
  });

  test("remote replaced while local deleted -> download", () => {
    expect(run([], [R("a.md", "n2")], base("a.md", "old", "n1"))).toEqual([{ type: "download", path: "a.md" }]);
  });

  test("conflict, local newer -> upload", () => {
    expect(run([L("a.md", "lnew", 200)], [R("a.md", "n2", 100)], base("a.md", "old", "n1"))).toEqual([{ type: "upload", path: "a.md" }]);
  });

  test("conflict, remote newer -> download", () => {
    expect(run([L("a.md", "lnew", 100)], [R("a.md", "n2", 200)], base("a.md", "old", "n1"))).toEqual([{ type: "download", path: "a.md" }]);
  });

  test("conflict, equal mtime -> upload (local wins tie)", () => {
    expect(run([L("a.md", "lnew", 100)], [R("a.md", "n2", 100)], base("a.md", "old", "n1"))).toEqual([{ type: "upload", path: "a.md" }]);
  });

  test("both deleted -> no action", () => {
    expect(run([], [], base("a.md", "x", "n1"))).toEqual([]);
  });

  test("same new file on both, no base -> conflict resolved by mtime (remote newer -> download)", () => {
    expect(run([L("a.md", "lx", 50)], [R("a.md", "n1", 90)], {})).toEqual([{ type: "download", path: "a.md" }]);
  });
});
```

- [ ] **Step 3: Run diff tests, verify they fail**

Run: `npm test -- diff`
Expected: FAIL (diff.ts still uses old `r.md5`).

- [ ] **Step 4: Rewrite diff.ts**

```ts
// src/sync/diff.ts
import { Action, LocalEntry, Manifest, RemoteEntry } from "./types";

export function diff(
  local: Map<string, LocalEntry>,
  remote: Map<string, RemoteEntry>,
  base: Manifest
): Action[] {
  const actions: Action[] = [];
  const paths = new Set<string>([...local.keys(), ...remote.keys(), ...Object.keys(base)]);

  for (const path of paths) {
    const l = local.get(path);
    const r = remote.get(path);
    const b = base[path];

    // Local content tracked by md5; remote change tracked by nodeId (MEGA has no content hash).
    const localChanged = l ? (!b || b.md5 !== l.md5) : !!b;
    const remoteChanged = r ? (!b || b.nodeId !== r.nodeId) : !!b;

    if (l && r) {
      if (!localChanged && !remoteChanged) continue;
      if (localChanged && remoteChanged) {
        actions.push({ type: l.mtime >= r.mtime ? "upload" : "download", path }); // last-write-wins, local wins ties
      } else if (localChanged) {
        actions.push({ type: "upload", path });
      } else {
        actions.push({ type: "download", path });
      }
      continue;
    }

    if (l && !r) {
      if (b && !localChanged) actions.push({ type: "deleteLocal", path });   // deleted remotely
      else actions.push({ type: "upload", path });                           // new local, or local edit beats remote delete
      continue;
    }

    if (!l && r) {
      if (b && !remoteChanged) actions.push({ type: "deleteRemote", path }); // deleted locally
      else actions.push({ type: "download", path });                        // new remote, or remote change beats local delete
      continue;
    }
    // !l && !r -> nothing
  }

  return actions;
}
```

- [ ] **Step 5: Run diff tests, verify pass**

Run: `npm test -- diff`
Expected: PASS.

- [ ] **Step 6: Rewrite manifest.test.ts**

```ts
// src/sync/manifest.test.ts
import { applyActionToManifest } from "./manifest";
import { Action, LocalEntry, RemoteEntry, Manifest } from "./types";

const local = new Map<string, LocalEntry>([["a.md", { path: "a.md", md5: "lmd5", mtime: 1, size: 7 }]]);
const remote = new Map<string, RemoteEntry>([["a.md", { path: "a.md", nodeId: "n9", size: 3, mtime: 2 }]]);

describe("applyActionToManifest", () => {
  test("upload records local md5/size and the new nodeId", () => {
    const a: Action = { type: "upload", path: "a.md" };
    const out = applyActionToManifest({}, a, local, remote, "n-new");
    expect(out["a.md"]).toEqual({ md5: "lmd5", nodeId: "n-new", size: 7 });
  });

  test("upload falls back to base nodeId when none returned", () => {
    const base: Manifest = { "a.md": { md5: "old", nodeId: "n-old", size: 1 } };
    const out = applyActionToManifest(base, { type: "upload", path: "a.md" }, local, remote);
    expect(out["a.md"].nodeId).toBe("n-old");
  });

  test("download records the downloaded md5 plus remote nodeId/size", () => {
    const a: Action = { type: "download", path: "a.md" };
    const out = applyActionToManifest({}, a, local, remote, undefined, "dmd5");
    expect(out["a.md"]).toEqual({ md5: "dmd5", nodeId: "n9", size: 3 });
  });

  test("deleteLocal removes the entry", () => {
    const base: Manifest = { "a.md": { md5: "x", nodeId: "n1", size: 1 } };
    expect(applyActionToManifest(base, { type: "deleteLocal", path: "a.md" }, local, remote)).toEqual({});
  });

  test("deleteRemote removes the entry", () => {
    const base: Manifest = { "a.md": { md5: "x", nodeId: "n1", size: 1 } };
    expect(applyActionToManifest(base, { type: "deleteRemote", path: "a.md" }, local, remote)).toEqual({});
  });
});
```

- [ ] **Step 7: Run manifest tests, verify they fail**

Run: `npm test -- manifest`
Expected: FAIL.

- [ ] **Step 8: Rewrite manifest.ts**

```ts
// src/sync/manifest.ts
import { Action, LocalEntry, Manifest, RemoteEntry } from "./types";

export function applyActionToManifest(
  base: Manifest,
  action: Action,
  local: Map<string, LocalEntry>,
  remote: Map<string, RemoteEntry>,
  newNodeId?: string,
  downloadedMd5?: string
): Manifest {
  const next: Manifest = { ...base };
  const { path } = action;
  switch (action.type) {
    case "upload": {
      const l = local.get(path);
      if (l) next[path] = { md5: l.md5, nodeId: newNodeId ?? base[path]?.nodeId ?? "", size: l.size };
      break;
    }
    case "download": {
      const r = remote.get(path);
      if (r) next[path] = { md5: downloadedMd5 ?? "", nodeId: r.nodeId, size: r.size };
      break;
    }
    case "deleteLocal":
    case "deleteRemote":
      delete next[path];
      break;
  }
  return next;
}
```

- [ ] **Step 9: Run manifest tests, verify pass**

Run: `npm test -- manifest`
Expected: PASS.

- [ ] **Step 10: Update localScanner.ts to record size**

In `src/sync/localScanner.ts`, change the file-entry construction (the `out.set` line) to include `size`:

```ts
out.set(file, { path: file, md5: md5Of(data), mtime: st?.mtime ?? 0, size: st?.size ?? data.byteLength });
```

- [ ] **Step 11: Update localScanner.test.ts assertions for size**

Open `src/sync/localScanner.test.ts`. Any assertion comparing a whole `LocalEntry` object must now include `size`. If the test's fake adapter `stat` returns a fixed size, assert that value; otherwise assert `size` equals the byte length of the file content. Run `npm test -- localScanner` and update each failing `toEqual` to include the `size` field until green.

- [ ] **Step 12: Rewrite remoteScanner.ts against StorageProvider**

```ts
// src/sync/remoteScanner.ts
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
```

- [ ] **Step 13: Rewrite remoteScanner.test.ts**

```ts
// src/sync/remoteScanner.test.ts
import { scanRemote } from "./remoteScanner";
import { RemoteNode } from "../mega/storageProvider";

function provider(tree: Record<string, RemoteNode[]>) {
  return { listChildren: async (id: string) => tree[id] ?? [] };
}

const file = (id: string, name: string): RemoteNode => ({ id, name, size: 1, mtime: 1000, isFolder: false });
const dir = (id: string, name: string): RemoteNode => ({ id, name, size: 0, mtime: 0, isFolder: true });

describe("scanRemote", () => {
  test("flattens nested folders into paths and records folder ids", async () => {
    const p = provider({
      root: [file("f1", "a.md"), dir("d1", "sub")],
      d1: [file("f2", "b.md")],
    });
    const scan = await scanRemote(p, "root");
    expect([...scan.files.keys()].sort()).toEqual(["a.md", "sub/b.md"]);
    expect(scan.files.get("sub/b.md")).toEqual({ path: "sub/b.md", nodeId: "f2", size: 1, mtime: 1000 });
    expect(scan.folderIds.get("")).toBe("root");
    expect(scan.folderIds.get("sub")).toBe("d1");
  });
});
```

- [ ] **Step 14: Run scanner tests, verify pass**

Run: `npm test -- remoteScanner`
Expected: PASS.

- [ ] **Step 15: Update engine.ts to use StorageProvider and thread the downloaded md5**

Apply these changes to `src/sync/engine.ts`:

1. Replace the DriveClient import with the provider import and import `md5Of`:

```ts
import { scanLocal, VaultAdapterLike, md5Of } from "./localScanner";
import { scanRemote } from "./remoteScanner";
import { StorageProvider } from "../mega/storageProvider";
```
(remove `import { DriveClient } from "../drive/driveClient";`)

2. In `EngineDeps`, change `client: DriveClient;` to `client: StorageProvider;`.

3. In `run()`, capture both the new nodeId and downloaded md5 from `apply` and pass them to the manifest:

```ts
for (const action of actions) {
  const applied = await this.apply(action, local, remote.files, folderIds, rootId);
  manifest = applyActionToManifest(manifest, action, local, remote.files, applied.nodeId, applied.md5);
  await saveManifest(manifest);
  this.tally(res, action);
}
```

4. Change `apply`'s signature/return and its `remote` param type, and use `nodeId`:

```ts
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
```

Add `import { Action, LocalEntry, Manifest } from "./types";` (add `LocalEntry` to the existing types import).

- [ ] **Step 16: Update engine.test.ts fake to the StorageProvider shape**

Replace the `fakeClient` in `src/sync/engine.test.ts` so it speaks the new interface (`listChildren` → `RemoteNode[]`, `uploadFile` → `RemoteNode`, `downloadFile` by nodeId), and update the deletion-test manifest entry to the new shape. Full replacement of `fakeClient` and the two affected tests:

```ts
import { RemoteNode } from "../mega/storageProvider";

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
```

Then update the affected tests' remote literals and manifests to the new shape:

```ts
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

test("ignored files are excluded from diff — no action for a newly-ignored remote file", async () => {
  const md5Secret = require("spark-md5").ArrayBuffer.hash(new TextEncoder().encode("top secret").buffer);
  const adapter = memAdapter({});
  const { client, calls, remote } = fakeClient({ "secret.md": { nodeId: "rid:s", content: "top secret", mtime: 1500 } });
  const ref = { m: { "secret.md": { md5: md5Secret, nodeId: "rid:s", size: 10 } } as Manifest };
  const res = await new SyncEngine(deps(adapter, client, ref, new IgnoreFilter(["secret.md"]))).sync();
  expect(calls.deletes).toBe(0);
  expect(res.deletedRemote).toBe(0);
  expect(remote["secret.md"]).toBeDefined();
});
```

(The "uploads a new local file" and "single-flight" tests need no change.)

- [ ] **Step 17: Run the full suite**

Run: `npm test`
Expected: PASS. All sync + mega + ignore + sanity tests green. (Drive/auth tests still exist and still pass; they are deleted in Task 9.)

- [ ] **Step 18: Commit**

```bash
git add src/sync src/mega
git commit -m "refactor: migrate sync core to StorageProvider and nodeId-anchored diff"
```

**Gate:** `npm test` green. (`npm run build` still red — expected; restored in Task 9.)

---

### Task 6: Settings model migration

**Files:**
- Modify: `src/settings.ts`

**Interfaces:**
- Produces: `GSyncSettings` with `email`, `password` (no `clientId`/`clientSecret`/`redirectUri`/`tokens`).

- [ ] **Step 1: Rewrite settings.ts**

```ts
// src/settings.ts
import { Manifest } from "./sync/types";

export interface GSyncSettings {
  email: string;
  password: string;
  rootFolder: string;
  ignorePatterns: string;   // newline-separated
  autoSync: boolean;
  intervalMinutes: number;
  syncOnStartup: boolean;
  manifest: Manifest;
}

export const DEFAULT_SETTINGS: GSyncSettings = {
  email: "",
  password: "",
  rootFolder: "Obsidian/Vault",
  ignorePatterns: "",
  autoSync: false,
  intervalMinutes: 10,
  syncOnStartup: false,
  manifest: {},
};
```

- [ ] **Step 2: Commit**

```bash
git add src/settings.ts
git commit -m "refactor: replace OAuth settings with MEGA email/password"
```

**Gate:** `npm test` green (settings has no test; `tsc` still red via main.ts — expected).

---

### Task 7: Plugin wiring (main.ts)

**Files:**
- Modify: `src/main.ts`

**Interfaces:**
- Consumes: `MegaSession`, `MegaClient` (Tasks 3–4), `SyncEngine` (Task 5), `GSyncSettings` (Task 6).
- Produces: plugin methods `isAuthed()`, `testConnection()`, `onCredentialsChanged()`, `signOut()` used by the settings tab (Task 8).

- [ ] **Step 1: Rewrite main.ts**

```ts
// src/main.ts
import { Notice, Plugin } from "obsidian";
import { DEFAULT_SETTINGS, GSyncSettings } from "./settings";
import { GSyncSettingTab } from "./ui/settingsTab";
import { MegaSession } from "./mega/megaSession";
import { MegaClient, MegaStorageLike } from "./mega/megaClient";
import { IgnoreFilter } from "./ignore";
import { SyncEngine, WriteAdapterLike } from "./sync/engine";
import { Manifest } from "./sync/types";

export default class GSyncPlugin extends Plugin {
  settings!: GSyncSettings;
  session!: MegaSession;
  private client!: MegaClient;
  private engine!: SyncEngine;
  private intervalId: number | null = null;

  async onload() {
    await this.loadSettings();

    this.session = new MegaSession(
      () => ({ email: this.settings.email, password: this.settings.password }),
      async (email, password) => {
        // Import lazily so the heavy crypto module only loads when actually logging in.
        const { Storage } = await import("megajs");
        const storage = new Storage({ email, password });
        await storage.ready;
        return storage as unknown as MegaStorageLike;
      }
    );
    this.client = new MegaClient(() => this.session.getStorage());
    this.engine = new SyncEngine({
      adapter: this.app.vault.adapter as unknown as WriteAdapterLike,
      client: this.client,
      ignore: new IgnoreFilter(this.settings.ignorePatterns.split("\n")),
      rootName: this.settings.rootFolder,
      loadManifest: () => this.settings.manifest,
      saveManifest: async (m: Manifest) => { this.settings.manifest = m; await this.saveSettings(); },
      log: (msg) => console.log(msg),
    });

    this.addRibbonIcon("refresh-cw", "g-sync: Sync now", () => this.syncNow());
    this.addCommand({ id: "sync-now", name: "Sync now", callback: () => this.syncNow() });

    this.addSettingTab(new GSyncSettingTab(this.app, this));

    this.reconfigureAutoSync();
    if (this.settings.syncOnStartup && this.isAuthed()) {
      this.syncNow();
    }
  }

  onunload() {
    if (this.intervalId !== null) window.clearInterval(this.intervalId);
  }

  async loadSettings() {
    this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());
  }

  async saveSettings() {
    await this.saveData(this.settings);
  }

  isAuthed(): boolean {
    return !!this.settings.email && !!this.settings.password;
  }

  /** Call when email/password change so the next sync re-logs-in. */
  onCredentialsChanged() {
    this.session.reset();
  }

  async testConnection() {
    if (!this.isAuthed()) { new Notice("g-sync: enter your MEGA email and password first."); return; }
    try {
      this.session.reset();
      await this.session.getStorage();
      new Notice("g-sync: connected to MEGA.");
    } catch (e) {
      new Notice("g-sync: MEGA login failed — " + (e as Error).message);
    }
  }

  async signOut() {
    this.settings.email = "";
    this.settings.password = "";
    this.session.reset();
    await this.saveSettings();
  }

  reconfigureAutoSync() {
    if (this.intervalId !== null) { window.clearInterval(this.intervalId); this.intervalId = null; }
    if (this.settings.autoSync) {
      const ms = Math.max(1, this.settings.intervalMinutes) * 60_000;
      this.intervalId = window.setInterval(() => this.syncNow(true), ms);
    }
  }

  async syncNow(silent = false) {
    if (!this.isAuthed()) {
      if (!silent) new Notice("g-sync: enter your MEGA email and password in settings first.");
      return;
    }
    // Apply any edited ignore patterns / folder before syncing. Reaches SyncEngine's
    // `private deps` (a plain JS property at runtime); keep these field names in sync with engine.ts.
    (this.engine as any).deps.ignore = new IgnoreFilter(this.settings.ignorePatterns.split("\n"));
    (this.engine as any).deps.rootName = this.settings.rootFolder;
    try {
      if (!silent) new Notice("g-sync: syncing…");
      const r = await this.engine.sync();
      if (r.skipped) { if (!silent) new Notice("g-sync: a sync is already running."); return; }
      const msg = `g-sync: ↑${r.uploaded} ↓${r.downloaded} ✗local ${r.deletedLocal} ✗remote ${r.deletedRemote}`;
      if (!silent || r.uploaded + r.downloaded + r.deletedLocal + r.deletedRemote > 0) new Notice(msg);
    } catch (e) {
      console.error(e);
      const msg = (e as Error).message ?? "";
      if (/credential|login|password|email/i.test(msg)) {
        new Notice("g-sync: MEGA login failed — check your email/password in Settings → g-sync.");
      } else {
        new Notice("g-sync: sync failed — " + msg);
      }
    }
  }
}
```

- [ ] **Step 2: Build (typecheck still expects settingsTab to be stale)**

Run: `npx tsc -noEmit -skipLibCheck`
Expected: errors ONLY in `src/ui/settingsTab.ts` (old settings fields) — fixed in Task 8. No other errors.

- [ ] **Step 3: Commit**

```bash
git add src/main.ts
git commit -m "feat: wire plugin to MEGA session/client; drop OAuth flow"
```

**Gate:** `npm test` green; `tsc` errors confined to settingsTab.ts.

---

### Task 8: Settings tab UI

**Files:**
- Modify: `src/ui/settingsTab.ts`

- [ ] **Step 1: Rewrite settingsTab.ts**

```ts
// src/ui/settingsTab.ts
import { App, Notice, PluginSettingTab, Setting } from "obsidian";
import type GSyncPlugin from "../main";
import type { GSyncSettings } from "../settings";

export class GSyncSettingTab extends PluginSettingTab {
  constructor(app: App, private plugin: GSyncPlugin) {
    super(app, plugin);
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();
    containerEl.createEl("h2", { text: "g-sync — MEGA" });

    const s = this.plugin.settings as GSyncSettings;

    new Setting(containerEl)
      .setName("MEGA email")
      .setDesc("The email address of your MEGA account.")
      .addText((t) => t.setValue(s.email).onChange(async (v) => {
        s.email = v.trim(); await this.plugin.saveSettings(); this.plugin.onCredentialsChanged();
      }));

    new Setting(containerEl)
      .setName("MEGA password")
      .setDesc("Stored locally in this vault's plugin data. 2FA accounts are not supported.")
      .addText((t) => { t.inputEl.type = "password"; t.setValue(s.password).onChange(async (v) => {
        s.password = v; await this.plugin.saveSettings(); this.plugin.onCredentialsChanged();
      }); });

    new Setting(containerEl)
      .setName("MEGA folder")
      .setDesc("Folder path in your MEGA drive to sync into (created if missing).")
      .addText((t) => t.setValue(s.rootFolder).onChange(async (v) => { s.rootFolder = v.trim() || "Obsidian/Vault"; await this.plugin.saveSettings(); }));

    new Setting(containerEl)
      .setName("Ignore patterns")
      .setDesc("One gitignore-style pattern per line. (.obsidian is always excluded.)")
      .addTextArea((t) => t.setValue(s.ignorePatterns).onChange(async (v) => { s.ignorePatterns = v; await this.plugin.saveSettings(); }));

    new Setting(containerEl)
      .setName("Auto-sync")
      .setDesc("Periodically sync in the background.")
      .addToggle((t) => t.setValue(s.autoSync).onChange(async (v) => { s.autoSync = v; await this.plugin.saveSettings(); this.plugin.reconfigureAutoSync(); }));

    new Setting(containerEl)
      .setName("Auto-sync interval (minutes)")
      .addText((t) => {
        t.inputEl.type = "number";
        t.inputEl.min = "1";
        t.setValue(String(s.intervalMinutes)).onChange(async (v) => {
          const n = parseInt(v, 10);
          s.intervalMinutes = Number.isFinite(n) && n > 0 ? n : 10;
          await this.plugin.saveSettings(); this.plugin.reconfigureAutoSync();
        });
      });

    new Setting(containerEl)
      .setName("Sync on startup")
      .addToggle((t) => t.setValue(s.syncOnStartup).onChange(async (v) => { s.syncOnStartup = v; await this.plugin.saveSettings(); }));

    new Setting(containerEl)
      .setName("Account")
      .setDesc(this.plugin.isAuthed() ? "Credentials saved." : "No credentials set.")
      .addButton((b) => b.setButtonText("Test connection").onClick(() => this.plugin.testConnection()))
      .addButton((b) => b.setButtonText("Sign out").onClick(async () => { await this.plugin.signOut(); new Notice("Signed out of g-sync."); this.display(); }));

    new Setting(containerEl)
      .setName("Sync now")
      .addButton((b) => b.setButtonText("Sync").onClick(() => this.plugin.syncNow()));
  }
}
```

- [ ] **Step 2: Full build**

Run: `npm run build`
Expected: `tsc` clean AND `main.js` emitted. (First fully-green build since Task 4.)

- [ ] **Step 3: Commit**

```bash
git add src/ui/settingsTab.ts
git commit -m "feat: MEGA email/password settings UI with Test connection"
```

**Gate:** `npm run build` clean; `npm test` green.

---

### Task 9: Delete Drive/OAuth code and update package metadata

**Files:**
- Delete: `src/drive/driveClient.ts`, `src/drive/driveClient.test.ts`, `src/auth/pkce.ts`, `src/auth/pkce.test.ts`, `src/auth/googleAuth.ts`, `src/auth/googleAuth.test.ts`, `callback/index.html`
- Modify: `package.json`

- [ ] **Step 1: Delete the obsolete files**

```bash
git rm src/drive/driveClient.ts src/drive/driveClient.test.ts \
       src/auth/pkce.ts src/auth/pkce.test.ts \
       src/auth/googleAuth.ts src/auth/googleAuth.test.ts \
       callback/index.html
```

- [ ] **Step 2: Update package.json description/keywords**

In `package.json`: change `"description"` to `"Two-way MEGA sync for Obsidian vaults."` and replace the `"google-drive"` keyword with `"mega"`.

- [ ] **Step 3: Confirm nothing references the deleted modules**

Run: `npx tsc -noEmit -skipLibCheck`
Expected: clean (no "cannot find module" for driveClient/googleAuth/pkce).

- [ ] **Step 4: Full build + full test suite**

Run: `npm run build && npm test`
Expected: build clean; all tests pass (no drive/auth tests remain).

- [ ] **Step 5: Commit**

```bash
git add -A
git commit -m "chore: remove Google Drive + OAuth code; update package metadata"
```

**Gate:** `npm run build` clean; `npm test` green.

---

### Task 10: Documentation rewrite + manual E2E

**Files:**
- Modify: `README.md`

- [ ] **Step 1: Rewrite README.md**

Replace the Google Drive / OAuth / GitHub Pages setup with MEGA setup. The README MUST cover:
1. **What it does** — two-way sync of an Obsidian vault to a MEGA folder; newest-edit-wins conflict resolution.
2. **Install** — copy `main.js`, `manifest.json`, `styles.css` into `<vault>/.obsidian/plugins/g-sync/`, enable in Community plugins.
3. **Configure** — Settings → g-sync: enter MEGA email + password, set the MEGA folder path, optional ignore patterns, optional auto-sync. Click **Test connection**.
4. **Limitations (v1):** plaintext password in `data.json` (advise a throwaway/dedicated MEGA account and not committing `data.json`); **2FA accounts unsupported**; relies on `megajs` (unofficial SDK); remote change detection is `nodeId`/size based (no content hash); no selective per-file sync UI.
5. Remove ALL references to Google, OAuth, Client ID/secret, redirect URI, and the callback page.

- [ ] **Step 2: Manual end-to-end verification (human)**

Build (`npm run build`), install into a throwaway vault pointed at a dedicated MEGA account, and verify: (a) Test connection succeeds; (b) a new local note uploads to the MEGA folder; (c) a note added on MEGA (e.g. via the web client) downloads; (d) a local delete removes the MEGA copy; (e) auto-sync fires on the configured interval. Record results in the task report. Fix any defects with a TDD cycle against the relevant module before closing.

- [ ] **Step 3: Commit**

```bash
git add README.md
git commit -m "docs: MEGA setup guide and v1 limitations"
```

**Gate:** `npm run build` clean; `npm test` green; manual E2E recorded.

---

## Self-Review

**Spec coverage:**
- StorageProvider abstraction → Task 2. MegaClient (upload=new node + delete old, downloadBuffer, mkdir) → Task 3. Email/password lazy login, no session resume → Task 4. nodeId-anchored diff + new RemoteEntry/ManifestEntry + LocalEntry.size + manifest md5 threading → Task 5. Settings model (remove OAuth, add email/password) → Task 6. main.ts (remove protocol handler/OAuth, MegaSession wiring, login-failed message) → Task 7. Settings tab (email/password, Test connection) → Task 8. Delete Drive/OAuth + callback + package metadata → Task 9. README limitations (plaintext pw, 2FA, megajs risk) + manual E2E → Task 10. Bundling spike risk gate → Task 1. All spec sections mapped.

**Placeholder scan:** No "TBD/TODO"; every code step shows full code. Test-update steps that can't be fully pre-written (localScanner.test size assertions, README prose) give exact, concrete instructions rather than "handle appropriately".

**Type consistency:** `RemoteNode {id,name,size,mtime,isFolder}`, `RemoteEntry {path,nodeId,size,mtime}`, `ManifestEntry {md5,nodeId,size}`, `LocalEntry {path,md5,mtime,size}` used identically across Tasks 2–8. `applyActionToManifest(base,action,local,remote,newNodeId?,downloadedMd5?)` defined in Task 5 Step 8 and called with that arity in Task 5 Step 15. `StorageProvider` method names match between interface (Task 2), MegaClient (Task 3), engine/scanner consumers (Task 5), and the engine fake (Task 5 Step 16). `MegaSession(getCreds, login)` constructor order matches Task 4 and the Task 7 wiring.
