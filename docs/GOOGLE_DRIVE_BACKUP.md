# Google Drive backup — how it works and how to set it up

VaultBook keeps books in the browser's IndexedDB on one device. Clearing site data, a private window or a different
browser means the books aren't there. Google Drive backup (1.71.0) is an **opt-in** encrypted copy in the user's own
Google Drive that a fresh browser can restore from.

## Why not "Chrome sync"?

Chrome Sync (bookmarks, passwords, autofill) is closed to websites: no web page can read from it or write to it, and
there's no supported way around that. A web app can, with the user's permission, use the user's Google Drive. That's
what this feature does. It works in any browser (Chrome, Edge, Firefox, Safari), not only Chrome.

## What the user sees

- **Settings → Backup and restore → Google Drive backup → Sign in with Google.** Google asks which account and
  whether VaultBook may "see, create, and delete its own configuration data in your Google Drive". That's all
  (1.91.0). *More private: lock backups with my own passphrase* is the optional second way.
- Automatic backup every 5/10/15/30/60 minutes while VaultBook is open and a company is open, only when something
  changed. **Back up now** at any time. A chip at the top (☁ Drive ✓ 4 min ago) shows the status.
- **Sign in with Google** on the company list, and **Versions and restore…** in Settings: shows the account, how many
  companies are backed up, each one's last backup time and its last 30 versions. Restore one, or all at once.
  Companies still locked with a passphrase show their count and time, with a box for the passphrase. The normal restore checks run (checksum, every
  transaction balances, integrity) before anything changes.
- **Use Google sign-in only…** (shown on a browser connected with a passphrase) makes the Google-stored key and copies
  the newest version of each company to it, using the key this browser remembers. The passphrase isn't asked. Old files
  are never deleted by this, and pruning only counts files of its own key.
- **Copy setup link** puts the client ID in a link (`#/?gdid=…`) for another computer. It never replaces an ID already set.
- **Cloud button, top right** (`#gd-sync`, 1.92.0): backs up now. Each version carries a random computer id (`dev`); if another
  computer made a version this one hasn't restored or passed on, it asks which copy to keep. Never merges.
- **Delete backups…** in the backup list: tick versions or a whole company, see what goes, type the current local time
  (12:43 → 1243; 12- or 24-hour, the minute just passed still counts). No password is stored anywhere. It is a guard
  against mistakes, not a secret.
- **Turn off on this browser** forgets the key on that browser. The Drive copies stay. To delete them: Google
  Drive → Settings → Manage apps → VaultBook → *Delete hidden app data*.

## Limits (honest list)

- **Sign-in lasts about an hour.** Without a server, Google gives a browser app a one-hour access token and no refresh
  token, and getting a new one needs a click (Google opens a small sign-in window). So automatic backups pause when the
  hour runs out or after VaultBook is reopened; the chip turns into **Reconnect Drive**, and one click resumes. The
  passphrase is remembered on the browser, so it isn't asked again.
  Removing that click would need a small backend that holds a refresh token, which conflicts with VaultBook's
  no-server design (AGENTS.md rule 5). Not done.
- **Backups run only while VaultBook is open**, for the company that's open. Browsers don't let a closed web page run.
- **Lost passphrase = lost Drive copies**, if you chose one and no browser is still connected. Neither Google nor VaultBook can recover it. Keep downloading backup files too.
- **One computer at a time.** Backups are copies; two computers changing the same company do not merge.
- **Changing the passphrase** isn't offered yet (it would need every Drive version re-encrypted). Workaround: turn off
  on every browser, delete the hidden app data in Drive, connect again with a new passphrase.
- **Not available from `file://`.** Google sign-in needs a web address (`https://…` or `http://localhost`).

## Security design

| Piece | What |
|---|---|
| Scope | `https://www.googleapis.com/auth/drive.appdata` only: VaultBook sees only its own files in Drive's hidden app-data folder |
| Key, Google sign-in only (default) | random 256-bit AES key in `vaultbook-key-google.json` in the app-data folder. **Whoever can open the Google account can open the backups, and Google could.** Encryption here only protects a backup file on its own |
| Key, own passphrase (optional) | PBKDF2-HMAC-SHA256, 600,000 rounds, random 16-byte salt → AES-256-GCM key |
| Passphrase key file | `vaultbook-key.json` in the app-data folder: salt, rounds, key id and an encrypted check value (never the passphrase or key). Every browser on that Google account derives the same key from the same passphrase |
| Backup file | `vaultbook-<companyId>-<time>.vbk`: the normal VaultBook backup JSON, gzip-compressed, AES-256-GCM with a random 96-bit IV; the company id is authenticated data, so a file can't be moved to another company unnoticed |
| What Google can read (passphrase) | company id, time, size. The company name and counts are in an encrypted label (file description) |
| Password-protected companies | the backup inside is the existing encrypted backup (company password or recovery key), then encrypted again with the Drive key |
| On the device | settings in `localStorage` `OfflineBooksUS.gdrive.v1`; the derived key as a **non-extractable** `CryptoKey` in its own IndexedDB database `OfflineBooksUS-gdrive`. No company database or schema changes |
| Access token | kept in memory only, never stored |
| Network | nothing until the user presses Connect or Restore. CSP allows only `accounts.google.com/gsi/*` (sign-in library) and `www.googleapis.com` (Drive API) |

## One-time setup: Google OAuth client ID (for whoever hosts VaultBook)

The app needs an OAuth **client ID** for the web address it's served from. It's free, takes about 10 minutes, and the
ID is not a secret (it's visible in any web page that uses it). No client secret is used.

1. Go to <https://console.cloud.google.com/> and create a project (e.g. "VaultBook").
2. **APIs & Services → Library →** search **Google Drive API → Enable**.
3. **Google Auth Platform (OAuth consent screen) → Get started.** App name *VaultBook*, your support email,
   audience **External**, your contact email. Save.
4. **Data access → Add or remove scopes →** add `https://www.googleapis.com/auth/drive.appdata` (shown as
   ".../auth/drive.appdata — See, create, and delete its own configuration data in your Google Drive"). Save.
5. **Audience →** while the app is in *Testing*, add the Google accounts that will use it under **Test users** (up to
   100). For everyone, press **Publish app**. `drive.appdata` is not a sensitive or restricted scope, so publishing
   shouldn't need Google's verification review, but Google decides that; check what the console says.
6. **Clients → Create client →** type **Web application**, name *VaultBook web*. Under **Authorized JavaScript
   origins** add every address VaultBook is opened from, scheme + host (+ port), no path. For example
   `https://<user>.github.io` and, for local testing, `http://localhost:8000`. No redirect URIs are needed. Create.
7. Copy the **Client ID** (`1234567890-abc…apps.googleusercontent.com`) and either:
   - **for everyone using this deployment:** put it in `app/js/gdrive.js` → `G.CLIENT_ID = '…';`, then run
     `python3 app/tools/build-site.py` and publish; or
   - **per browser:** paste it in Settings → Backup and restore → Google Drive backup → *Google OAuth client ID* (or in
     the prompt that **Restore from Google Drive…** shows).

To try it locally: `cd app && python3 -m http.server 8000`, open `http://localhost:8000/`, and use
`http://localhost:8000` as the JavaScript origin.

## Code and tests

- `app/js/gdrive.js` — engine: key file, seal/unseal, Drive REST client (multipart, resumable over 4 MB), versions,
  device state, Google Identity Services token client (loaded on demand).
- `app/js/ui-gdrive.js` — Settings card, topbar chip, scheduler (30-second tick, never opens a sign-in window on its
  own), restore picker. `UI.restoreFlow(file, id, { keepId })` keeps the company id when restoring into a browser that
  doesn't have that company.
- `app/tests/gdrive.tests.js` (Node, fake Drive): wrong passphrase, tamper, swapped company, protected company,
  versions pruned to N, resumable upload, expired sign-in.
- `app/tests/dev/gdrive_ui.py` (Playwright over `http://127.0.0.1`, fake Google sign-in and Drive): client ID entry,
  connect, nothing readable uploaded, unchanged skip, Reconnect chip, restore into a brand-new browser profile.
- Not yet verified against the real Google services: that needs the client ID above.
