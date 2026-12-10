# ITG account maps

A password-protected static site on Azure Static Web Apps. Each password opens a different set of accounts:

| Password  | Sees                                         |
|-----------|----------------------------------------------|
| Singulier | Every account, with the account picker       |
| Costa     | Costa only (no picker)                       |
| John Lewis| John Lewis only                              |
| Dunelm    | Dunelm only                                  |
| Essity    | Essity only                                  |

There is no username. The page is encrypted at build time, so the deployed site contains no readable account content.

![Login screen](docs/login-desktop.png)

## How it works

- `tools/build.mjs` reads the plaintext page from `src/index.html` and the passwords from `secrets/passwords.json`.
- Each account section is encrypted with its own random AES-256-GCM key.
- Each password gets a key slot holding only the account keys it may open. The slot is encrypted with a key derived from the password (PBKDF2-SHA256, 600,000 iterations).
- The browser derives the key from what is typed and tries it against each slot. Only the matching slot opens.
- Account names, content and which password maps to which account are all inside the ciphertext.
- After unlocking, the keys are kept in `sessionStorage` for that tab only. **Sign out** or closing the tab clears them.

`src/` and `secrets/` are git-ignored. **Only `dist/` is committed and deployed.**

## Build and deploy

Needs Node 18 or later. No npm install.

1. Put the latest plaintext page at `src/index.html`.
2. First time only, create passwords. This prints them once:

   ```bash
   node tools/build.mjs --init
   ```

3. Build:

   ```bash
   node tools/build.mjs
   ```

4. Commit `dist/` and push to `main`. The GitHub Action deploys `dist/` as-is.

Each build re-encrypts everything with new keys, so open sessions are signed out after a deploy.

### Changing passwords or access

Edit `secrets/passwords.json`, rebuild, commit `dist/`. Example:

```json
{
  "users": [
    { "name": "Singulier", "password": "xxxxx-xxxxx-xxxxx-xxxxx", "accounts": "all" },
    { "name": "Costa", "password": "xxxxx-xxxxx-xxxxx-xxxxx", "accounts": ["costa"] }
  ]
}
```

`name` is a local label only and is never published. Account ids are the section ids without `acct-` (`costa`, `jl`, `dunelm`, `essity`). A new account section in `src/index.html` is picked up automatically. Add it to the right users.

To revoke a password, remove it and rebuild. Anyone who saved the old encrypted page can still open it with the old password, so treat revocation as "no access to future versions".

## Security limits

- **Password strength is the only defence.** The encrypted page is public, so anyone can try guesses offline with no rate limit. The build refuses passwords under 14 characters. Use the generated ones (about 99 bits).
- One site-wide salt is used so login runs the key derivation once. That lets an attacker test a guess against all slots at once. With strong passwords this does not matter.
- Send passwords over a different channel from the link (for example the link by email, the password by phone or Teams).
- `dist/staticwebapp.config.json` sets a strict Content Security Policy, `noindex` and no-referrer headers.

## Brand

Taken from inspiredthinking.group (December 2026): Poppins, pink `#db1c97` (hover `#ff0099`), indigo `#180044` / `#170343`, purple `#7f30cc` / `#a850f4`, and the ITG logo. Poppins is self-hosted under the SIL Open Font License (`web/fonts/OFL.txt`).

## Layout

```
src/index.html            plaintext page (git-ignored)
secrets/passwords.json    passwords (git-ignored)
tools/build.mjs           encrypt + build
web/                      login template, app.js, app.css, fonts, logo, SWA config
dist/                     encrypted output (committed, deployed)
```
