# g-sync → MEGA conversion — design

**Date:** 2026-06-28
**Status:** Approved (design); pending implementation plan
**Supersedes the storage/auth layer of:** `2026-06-28-g-sync-design.md` (Google Drive)

## Goal

Convert g-sync from a Google Drive backend to MEGA. This is a full replacement —
no Drive code or OAuth machinery remains. The sync *orchestration* (engine loop,
local scanner, ignore filtering, manifest resumability) is preserved; the storage
backend, authentication, remote scanning, and the change-detection predicates in
the diff are rewritten.

## Key constraints from MEGA / `megajs`

These facts (verified against the `megajs` v1 API docs) drive the design:

1. **No content hash.** MEGA file nodes expose `name`, `size`, `timestamp`
   (unix seconds), `nodeId`, `key`, `children`, `directory`. There is no MD5 or
   equivalent content checksum. The current diff relies on remote `md5Checksum`,
   so its remote-change predicate must be re-anchored.
2. **No in-place edit.** "Replacing" a file means uploading a *new* node and
   deleting the old one. Consequently **every remote write produces a new
   `nodeId`**, which makes `nodeId` a reliable change signal.
3. **Email + password login.** `new Storage({ email, password })`. No documented
   session-token (`sid`) resumption as a login input, so credentials are stored
   and used to log in each Obsidian session.
4. **2FA** is supported by the lib (`secondFactorCode`) but is out of scope for v1.

## Decisions (confirmed with user)

- **Credentials:** store `email` + `password` in the plugin's `data.json`
  (same trust model as today's OAuth secrets); auto-login at startup and before
  sync.
- **Change detection:** manifest-anchored. Local side keeps a real `md5`; remote
  change is detected by `nodeId` mismatch vs. the manifest snapshot (`size` as a
  backstop). Hash-on-download is rejected (would pull the whole vault each sync).

## Architecture

Introduce a thin `StorageProvider` interface so the engine and remote scanner
depend on an abstraction rather than `DriveClient`. Implement it once for MEGA.
Delete the Drive implementation entirely.

```
StorageProvider (interface)        ← engine + remoteScanner depend on this
  └─ MegaClient implements it      ← wraps a logged-in megajs Storage
MegaSession                        ← lazy login (email+password), caches Storage
```

### `StorageProvider` interface

```ts
export interface RemoteNode {
  id: string;        // MEGA nodeId
  name: string;
  size: number;
  mtime: number;     // ms epoch (MEGA timestamp * 1000)
  isFolder: boolean;
}

export interface StorageProvider {
  ensureRootFolder(path: string): Promise<string>;            // returns folder nodeId
  listChildren(folderId: string): Promise<RemoteNode[]>;
  getOrCreateFolder(name: string, parentId: string): Promise<string>;
  uploadFile(parentId: string, name: string, data: ArrayBuffer,
             existingId?: string): Promise<RemoteNode>;        // creates new node; deletes existingId if given
  downloadFile(fileId: string): Promise<ArrayBuffer>;
  deleteFile(fileId: string): Promise<void>;
}
```

`MegaClient` maps these to `megajs`:
- `ensureRootFolder` — split path on `/`, `mkdir`/find each segment under
  `storage.root`, return the leaf folder's `nodeId`.
- `listChildren` — read `folder.children`, map each node to `RemoteNode`
  (`directory` → `isFolder`, `timestamp*1000` → `mtime`).
- `getOrCreateFolder` — find existing child folder by name or `folder.mkdir(name)`.
- `uploadFile` — `folder.upload(name, data).complete`; if `existingId` is passed,
  `deleteFile(existingId)` after the new upload succeeds. Returns the new node.
- `downloadFile` — `file.downloadBuffer()` → `ArrayBuffer`.
- `deleteFile` — `file.delete(true)` (permanent) on the node looked up via
  `storage.files[id]`.

`MegaSession` performs login lazily on first use and caches the ready `Storage`.
`isAuthed()` returns true when `email` and `password` are both non-empty.

## Data model changes

```ts
// types.ts
RemoteEntry   { path: string; nodeId: string; size: number; mtime: number }   // was: fileId, md5, mtime
ManifestEntry { md5: string; nodeId: string; size: number }                   // was: md5, driveFileId
```

`md5` in the manifest is the local content hash captured at last sync; `nodeId`
and `size` are the remote snapshot at last sync.

## Diff changes (`diff.ts`)

The control-flow structure is unchanged. Only the change predicates and the
"identical" shortcut change:

```
localChanged  = l ? (!b || b.md5    !== l.md5)    : !!b   // unchanged from today
remoteChanged = r ? (!b || b.nodeId !== r.nodeId) : !!b   // NEW: nodeId-based
```

- Replace the old `if (l && r && l.md5 === r.md5) continue;` (cross-side md5
  compare, impossible on MEGA) with: when `l && r`, if `!localChanged &&
  !remoteChanged` → continue.
- Conflict (`localChanged && remoteChanged`) tiebreak stays `l.mtime >= r.mtime`
  → upload else download.
- The `l && !r`, `!l && r`, and `!l && !r` branches keep today's logic, using the
  new predicates.

## Manifest changes (`manifest.ts`)

- `upload`: `next[path] = { md5: l.md5, nodeId: newNodeId ?? base[path]?.nodeId ?? "", size: l.size }`.
  > Note: local `size` is needed for the manifest. `LocalEntry` currently has
  > `{ path, md5, mtime }`; add `size` to `LocalEntry` and have `localScanner`
  > populate it (vault adapter `stat` provides size). For `download`, remote size
  > is taken from the `RemoteEntry`.
- `download`: `next[path] = { md5: r-content-md5, nodeId: r.nodeId, size: r.size }`.
  > The downloaded bytes are hashed locally to fill `md5` (we have the buffer in
  > hand during a download), so the manifest's local-side `md5` stays accurate
  > for the next diff. The engine computes this hash and passes it through.
- `deleteLocal` / `deleteRemote`: delete the entry (unchanged).

## Remote scanner (`remoteScanner.ts`)

Walk the MEGA folder tree from the root `nodeId` via `listChildren`, building
`Map<path, RemoteEntry>` and `Map<path, folderNodeId>`. Folder detection uses
`RemoteNode.isFolder` instead of the Drive folder MIME constant.

## Engine (`engine.ts`)

- Depend on `StorageProvider` instead of `DriveClient`.
- On `download`, hash the downloaded buffer (`spark-md5`, already a dependency)
  and thread that md5 into `applyActionToManifest` so the manifest records the
  true local content hash.
- Folder-ensuring and the per-action persistence loop are unchanged.

## Settings (`settings.ts`)

- **Remove:** `clientId`, `clientSecret`, `redirectUri`, `tokens`.
- **Add:** `email: string`, `password: string`.
- **Keep:** `rootFolder` (default `"Obsidian/Vault"`), `ignorePatterns`,
  `autoSync`, `intervalMinutes`, `syncOnStartup`, `manifest`.

## Plugin wiring (`main.ts`)

- Remove `registerObsidianProtocolHandler` and the OAuth start flow.
- Construct `MegaSession(email, password)` → `MegaClient(session)` → `SyncEngine`.
- `isAuthed()` = credentials present. The auth-expiry branch in `syncNow`'s
  catch becomes a generic "login failed — check email/password in Settings".
- Auto-sync timer, ignore/rootFolder live-reload, and startup sync are unchanged.

## Settings tab (`ui/settingsTab.ts`)

- Email field + password field (password input type).
- **"Test connection"** button: attempts a login and reports success/failure via
  a `Notice` (replaces the OAuth "Connect" button).
- Keep root folder, ignore patterns, auto-sync, interval, sync-on-startup fields.

## Files

**New:** `src/mega/storageProvider.ts` (interface + `RemoteNode`),
`src/mega/megaClient.ts`, `src/mega/megaSession.ts` (+ tests).
**Rewritten:** `types.ts`, `diff.ts`, `manifest.ts`, `remoteScanner.ts`,
`engine.ts`, `localScanner.ts` (add `size`), `settings.ts`, `main.ts`,
`ui/settingsTab.ts`, `README.md`, `package.json` (name/description, add `megajs`).
**Deleted:** `src/auth/pkce.ts`, `src/auth/googleAuth.ts`, `src/drive/`,
`callback/index.html` (+ their tests).

## Testing

- Unit-test `MegaClient` against a mocked `Storage` (stub `root`, `children`,
  `upload`, `downloadBuffer`, `mkdir`, `delete`, `files`).
- Rework `diff.test.ts` for the `nodeId`-based remote predicate (add cases:
  remote node replaced → new nodeId → download; same nodeId → no-op; conflict
  tiebreak).
- Rework `remoteScanner.test.ts` and `engine.test.ts` against the
  `StorageProvider` interface.
- Update `manifest.test.ts` and `localScanner.test.ts` for the new entry shapes
  (`nodeId`, `size`).
- Keep `ignore.test.ts` and `sanity.test.ts` as-is.

## Risks

1. **Bundling `megajs` into Obsidian (highest).** It must bundle via esbuild and
   run in Electron's renderer (WebCrypto/Node shims). **The implementation plan
   starts with a bundling spike** — add `megajs`, import it, build, and load the
   plugin — before any feature work. If it can't bundle/run, stop and reassess.
2. **Plaintext password** in `data.json` — documented in README; same exposure as
   today's OAuth secrets.
3. **2FA accounts** unsupported in v1 — documented limitation.
4. **`timestamp` is node creation (upload) time**, not the original file mtime.
   Acceptable for newest-write-wins ordering; noted so reviewers don't expect
   local-mtime fidelity on the remote side.
