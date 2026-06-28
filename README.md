# g-sync

Two-way sync your Obsidian vault's notes and attachments with your own MEGA cloud folder. Manual or interval-based. Newest-edit-wins conflict resolution.

## How it works

Every sync run compares your local vault files against the MEGA folder you configure. Files that exist only locally are uploaded; files that exist only remotely are downloaded; files that differ are resolved by modification time — the newer copy wins. Deletions on either side are propagated to the other. The `.obsidian/` folder and any patterns you add to the ignore list are always excluded.

## Install

1. Build the plugin (or download a release) to get `main.js`, `manifest.json`, and `styles.css`.
2. Copy those three files into `<vault>/.obsidian/plugins/g-sync/`.
3. In Obsidian: **Settings → Community plugins → Installed plugins**, toggle **g-sync** on.

## Configure

Open **Settings → g-sync** and fill in the following fields.

| Field | Description |
|---|---|
| **MEGA email** | The email address of your MEGA account. |
| **MEGA password** | Your MEGA account password (see security note below). |
| **MEGA folder** | Folder path inside your MEGA drive to sync into (e.g. `Obsidian/Vault`). Created automatically if it does not exist. |
| **Ignore patterns** | One gitignore-style pattern per line. `.obsidian` is always excluded. |
| **Auto-sync** | Toggle to enable background sync on a fixed interval. |
| **Auto-sync interval (minutes)** | How often background sync runs (minimum 1 minute). |
| **Sync on startup** | Run a sync automatically when Obsidian loads. |

After filling in your email and password, click **Test connection** to verify the credentials. A notice will confirm success or report the error.

To trigger a manual sync at any time, click **Sync** in the settings panel or use the ribbon icon (circular arrows).

To clear your credentials, click **Sign out**.

## Conflict handling

Newest-edit-wins by modification time. When the same note has been edited on two devices before syncing, the copy with the later `mtime` overwrites the other. Sync from a single source of truth when connecting a second device for the first time to avoid unintended overwrites.

## Limitations (v1)

**Plaintext password storage.** Your MEGA password is stored in plaintext inside `<vault>/.obsidian/plugins/g-sync/data.json`. Recommendations:
- Use a dedicated or throwaway MEGA account for this vault rather than your primary account.
- Do not commit `data.json` to version control — add it to `.gitignore`.

**2FA accounts unsupported.** MEGA accounts with two-factor authentication enabled cannot be used. Use a non-2FA account.

**Unofficial SDK.** g-sync relies on [megajs](https://github.com/qgustavor/megajs), an unofficial, community-maintained MEGA SDK. It is not supported by MEGA and may break if MEGA changes its API.

**Remote change detection is nodeId-based.** The sync engine identifies remote changes by MEGA's node ID — every remote write produces a new node ID. There is no content-hash or size comparison for remote files.

**Upload duplicate-name window.** If an upload succeeds but the subsequent delete of the old MEGA node fails, two files can briefly share the same name on MEGA; the next sync resolves to one of them.

**No selective per-file sync UI.** The entire MEGA folder is synced in or out. There is no UI to pin, exclude, or pause individual files (beyond ignore patterns).

**No rate-limit retry.** A network or API error aborts the current sync run. State remains consistent — run **Sync** again to resume.

## Privacy

Credentials are stored locally in the vault's plugin data (`data.json`) and are sent only to MEGA's servers during login. No data is transmitted to any third party.
