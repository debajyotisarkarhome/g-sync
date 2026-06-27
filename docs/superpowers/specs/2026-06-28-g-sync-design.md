# g-sync — Google Drive Vault Sync for Obsidian

**Status:** Design approved (2026-06-28)

## Summary

`g-sync` is an Obsidian community-style plugin that performs **two-way sync** of
a vault's notes and attachments with a dedicated folder in the user's own Google
Drive. It works on **both desktop and mobile**. Sync can be triggered
**manually** (command + ribbon) and/or **automatically** (optional toggle:
interval + on startup). Conflicts are resolved **last-write-wins**. The
`.obsidian` config folder is excluded by default, with support for a
user-defined ignore list.

## Goals

- Two-way sync between a local Obsidian vault and a dedicated Google Drive folder.
- Cross-platform: identical behavior on desktop (Electron) and mobile (webview).
- Manual trigger ("Sync now" command + ribbon icon) always available.
- Optional auto-sync (off by default): configurable interval + sync-on-startup.
- Safe, resumable syncs that never corrupt the vault on interruption.
- Private by design: data only ever touches the user's *own* Google OAuth app,
  and the plugin can only see files it created (`drive.file` scope).

## Non-Goals (v1)

- On-change / real-time sync (auto-sync is interval + startup only, not per-keystroke).
- Conflict-copy or interactive merge UI (last-write-wins chosen).
- Syncing the `.obsidian` config folder (excluded by default).
- Multi-account or multi-remote backends (Google Drive only).

## Decisions

| Decision | Choice | Rationale |
|---|---|---|
| Platforms | Desktop + mobile | Mobile is where built-in options fail (no Drive client). |
| Sync direction | Two-way | Edit anywhere, changes flow both directions. |
| Conflict policy | Last-write-wins | User preference; simplest behavior. Compare via newer `modifiedTime`. |
| Trigger | Manual + optional auto-sync | Manual always available; auto-sync (interval + startup) opt-in, off by default. |
| Auth | User's own Google "Web application" OAuth client (client_id + client_secret), PKCE | Free, private, no Google verification. Secret is the user's own app secret, stored locally only; PKCE adds defense in depth. |
| Drive scope | `drive.file` | Plugin only sees files it created — never the rest of the user's Drive. |
| Sync surface | Notes + attachments, exclude `.obsidian`, plus user ignore list | Clean separation of content from per-device config. |

## Architecture

Logic is split so the correctness-critical diff is a **pure, unit-testable
function**, while all I/O is isolated behind thin clients.

```
src/
  main.ts            Plugin entry; wires modules; registers command/ribbon and
                     the auto-sync interval + on-startup hook.
  auth/
    googleAuth.ts    OAuth PKCE flow, token storage + silent refresh,
                     obsidian:// deep-link callback handling, re-auth prompt.
  drive/
    driveClient.ts   Minimal Google Drive REST client (list, download, upload,
                     create folder, delete) over Obsidian requestUrl.
  sync/
    localScanner.ts  Enumerate vault files -> { path, md5 }, applying ignore rules.
    remoteScanner.ts Enumerate Drive vault tree -> { path, fileId, md5, modifiedTime }.
    diff.ts          PURE: (local, remote, base) -> Action[]. No I/O.
    manifest.ts      Load/save local-only last-sync state.
    engine.ts        Orchestrate: scan -> diff -> apply each action -> record
                     progress. Holds the single-flight (in-progress) guard.
  ignore.ts          gitignore-style matching; always excludes .obsidian + user patterns.
  ui/
    settingsTab.ts   Settings UI (auth, folder name, ignore patterns,
                     auto-sync toggle + interval + on-startup toggle).
    status.ts        Notices / progress feedback.
```

**Stack:** TypeScript + esbuild (standard `obsidian-sample-plugin` toolchain),
a small pure-JS md5 library (e.g. `spark-md5`), no heavy dependencies. All HTTP
goes through Obsidian's `requestUrl` (works on mobile, avoids CORS).

## Sync Algorithm (three-way merge)

A **local-only manifest** records the last-synced state per file:
`{ path: { md5, driveFileId } }`. It never syncs to Drive (lives in the
plugin's local data).

On **Sync now**:

1. **Scan local** files via the Vault adapter → `path → md5` (apply ignore rules).
2. **Scan remote** Drive vault folder (recursive) → `path → { fileId, md5, modifiedTime }`.
3. **Load base** = last-sync manifest.
4. **Diff** each path by comparing Local (L) / Remote (R) / Base (B):
   - `L≠B`, `R==B` → **upload** local.
   - `R≠B`, `L==B` → **download** remote.
   - path in B, missing in L → **delete remote** (deleted locally).
   - path in B, missing in R → **delete local** (deleted remotely).
   - new in L only → **upload**; new in R only → **download**.
   - `L≠B` **and** `R≠B` (conflict) → **last-write-wins**: newer
     `modifiedTime` overwrites the other.
5. **Apply** actions one at a time; **update the manifest after each success**.

Change detection uses md5 (Drive returns `md5Checksum` for free), so only files
that genuinely changed are transferred — not the whole vault every sync.

**Resumability:** because the manifest is updated per successful action, an
interrupted sync (e.g. lost mobile signal) leaves a consistent state; the next
sync simply continues. The operation is idempotent.

**Conflict caveat:** last-write-wins compares `modifiedTime`, which can be wrong
under cross-device clock drift. This is an accepted trade-off of the chosen
policy. (A future "keep both" mode could be added without changing the diff's
structure.)

## Triggering Sync

- **Manual:** "Sync now" command + ribbon icon, always available.
- **Auto-sync (optional, off by default):** a settings toggle enables:
  - **Interval** — sync every *N* minutes (configurable, default 10).
  - **On startup** — sync once when Obsidian/the plugin loads (toggle).
- **Single-flight guard:** an in-progress flag ensures only one sync runs at a
  time. If a sync is already running, a new trigger (manual or interval) is a
  no-op (optionally queues one follow-up run). Prevents overlapping syncs from
  auto + manual firing together.
- Auto-sync failures are silent-but-logged (Notice on first failure, then
  backoff) so a flaky network doesn't spam the user.

## Authentication & Drive Layout

- **One-time setup:** user creates a free Google Cloud project, enables the
  Drive API, configures the OAuth consent screen (publishing status
  "In production" to avoid 7-day refresh-token expiry), and creates an OAuth
  client. The plugin ships step-by-step instructions. Publishing status note:
  "Testing" status expires refresh tokens after 7 days; "In production"
  (even unverified, click-through warning) issues long-lived tokens — required.
- **PKCE flow:** the user creates a "Web application" OAuth client and pastes its
  `client_id` + `client_secret` into plugin settings (their own app's secret,
  stored in local plugin data only — never transmitted anywhere but Google).
  Auth URL → Google consent → static callback page → `obsidian://` deep link →
  plugin captures the code → exchanges it (with PKCE `code_verifier` +
  `client_secret`) for tokens. Identical on desktop and mobile.
- **Static callback page:** a generic, secret-free HTML page (shipped in the
  repo, deployed once to e.g. GitHub Pages) registered as the OAuth redirect
  URI. It only forwards `code`/`state` to `obsidian://g-sync-callback`.
- **Scope:** `drive.file` only.
- **Drive layout:** a dedicated root folder (configurable, default
  `Obsidian/<vaultName>`) mirrors the vault's folder tree. Folder IDs are cached
  during a sync to avoid repeated lookups.

## Error Handling

- **Network / interruption:** abort cleanly, report via Notice, manifest stays
  consistent → safe retry.
- **Token expiry:** auto-refresh; on refresh failure, prompt re-auth.
- **Drive rate limits (429 / 403 userRateLimitExceeded):** exponential-backoff retry.
- **Large files:** Drive *resumable* upload above a size threshold; simple
  (multipart) upload below it.
- **Partial folder creation:** folder-ID cache + create-if-missing keeps the
  remote tree consistent.

## Testing

- **TDD** on pure modules:
  - `diff.ts` — full case matrix (every L/R/B combination, including deletes,
    new files, and conflicts).
  - `ignore.ts` — pattern matching incl. always-exclude `.obsidian`.
- **`engine.ts`** — tested against a mocked `DriveClient` (no network).
- **Manual end-to-end** on a real test vault: desktop ↔ mobile round-trips,
  conflict scenarios, deletions, interruption/resume.

## Open Items / Future

- Optional "keep both (conflict copy)" policy.
- On-change / debounced-on-idle auto-sync (beyond interval + startup).
- Large-file streaming refinements.
