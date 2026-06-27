# g-sync

Two-way sync your Obsidian vault's notes and attachments with your own Google Drive. Works on desktop and mobile. Manual or interval-based. Last-write-wins conflict handling.

## One-time setup

### 1. Deploy the callback page
- Put `callback/index.html` on any static HTTPS host (e.g. GitHub Pages).
  For GitHub Pages: create a repo `g-sync-callback`, add `index.html` to it,
  enable Pages, and note the URL, e.g. `https://USER.github.io/g-sync-callback/`.

### 2. Create Google OAuth credentials
1. Go to https://console.cloud.google.com/ and create (or pick) a project.
2. **APIs & Services → Library →** enable **Google Drive API**.
3. **APIs & Services → OAuth consent screen:**
   - User type: **External**. Fill in app name + your email.
   - **Scopes:** add `.../auth/drive.file`.
   - **Test users:** add your Google account. (Only consulted while in Testing status — safe to skip once you publish below.)
   - **Publishing status:** click **Publish app** → **In production**.
     (Testing status expires your login every 7 days; production issues
     long-lived tokens. You'll see an "unverified app" warning — that's fine
     for your own personal use; click **Advanced → Go to … (unsafe)**.)
4. **APIs & Services → Credentials → Create credentials → OAuth client ID:**
   - Application type: **Web application**.
   - **Authorized redirect URIs:** add your callback page URL from step 1
     (exactly, including the trailing slash).
   - Create, then copy the **Client ID** and **Client secret**.

### 3. Configure the plugin
- Install the plugin (copy `main.js`, `manifest.json`, `styles.css` into
  `<vault>/.obsidian/plugins/g-sync/`), enable it in Community plugins.
- Open **Settings → g-sync** and fill in:
  - Client ID, Client secret, Redirect URI (your callback URL).
  - Drive folder (default `Obsidian/Vault`), ignore patterns, auto-sync options.
- Click **Connect**, approve in the browser; you'll be bounced back into Obsidian.
- Click **Sync** (or the ribbon icon) to run your first sync.

## Conflict handling
Last-write-wins by modification time. Editing the *same* note on two devices
before syncing means the newer save overwrites the older one.

## Limitations (v1)

**Conflict onboarding:** g-sync uses last-write-wins by modification time. When connecting a second device that already has its own divergent copies of notes, the newer `mtime` wins per file and can silently overwrite the other side. Sync from a single source of truth first, or be aware that `mtime` will arbitrate.

**Ignored files:** files matching an ignore pattern are left entirely out of scope — they are not uploaded, downloaded, or deleted. A file already on Drive that you later add to the ignore list stays on Drive untouched; it is not removed.

**No rate-limit retry (v1):** a Google 429 or 403 rate-limit error aborts the current sync run. State is consistent, so just run Sync again — it resumes safely.

**Large attachments (v1):** uploads are multipart and buffered in memory. Very large attachments may fail with a memory or timeout error. Resumable upload is planned but not implemented in v1.

## Privacy
The plugin uses the `drive.file` scope, so it can only see files it created in
your chosen folder — never the rest of your Drive. Credentials and tokens are
stored locally in the vault's plugin data and sent only to Google.
