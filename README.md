# ITG account maps

A password-protected site on Azure Static Web Apps. There is no username. Each password shows different accounts:

| Password   | Sees                                   |
|------------|----------------------------------------|
| Singulier  | Every account, with the account picker |
| Costa      | Costa only (no picker)                 |
| John Lewis | John Lewis only                        |
| Dunelm     | Dunelm only                            |
| Essity     | Essity only                            |

![Login screen](docs/login-desktop.png)

## Updating the content (developers)

Replace `content/index.html` with the new page and commit it to `main`. Nothing else. The GitHub Action deploys it in about two minutes. See `content/README.md`.

## How it works

- `public/` is the only thing served as files: the ITG login page, styles, fonts and logo. It contains no account content.
- `api/` is an Azure Function (included free with Static Web Apps). At deploy time the workflow copies `content/index.html` into it, so the page is never a public file.
- On login the function checks the password and returns only the accounts that password may see. Other accounts never reach the browser.
- A signed, HttpOnly session cookie keeps people signed in for up to 12 hours or until they close the browser. **Sign out** ends it.
- Passwords are not case-sensitive.
- Failed attempts are limited to 5 per 15 minutes per IP address, and 60 per minute overall, with a short delay on each failure. This is what makes 6-character passwords workable.

## Passwords (one-off setup in Azure)

The passwords live in Azure, not in the repo. Two settings, under **Azure portal → your Static Web App → Settings → Environment variables** (production):

| Name             | Value                                                       |
|------------------|-------------------------------------------------------------|
| `ITG_PASSWORDS`  | JSON, see below                                             |
| `SESSION_SECRET` | A long random string (at least 32 characters)               |

```json
{"Singulier":{"password":"AB12CD","accounts":"all"},"Costa":{"password":"EF34GH","accounts":["costa"]},"John Lewis":{"password":"JK56LM","accounts":["jl"]},"Dunelm":{"password":"NP78QR","accounts":["dunelm"]},"Essity":{"password":"ST92UV","accounts":["essity"]}}
```

Account ids are the section ids in the page without `acct-`: `costa`, `jl`, `dunelm`, `essity`. A user can have several, for example `["costa","jl"]`.

To generate a full set of random 6-character passwords and a secret, run this once and paste the output into Azure:

```bash
node tools/new-passwords.mjs
```

Changing a password in Azure signs that user out straight away. Changing `SESSION_SECRET` signs everyone out.

## Local preview (optional)

```bash
ITG_PASSWORDS='{"Dev":{"password":"DEV123","accounts":"all"}}' SESSION_SECRET=local-preview-secret-at-least-32-chars node tools/dev-server.mjs
```

Then open http://localhost:4280 and use `DEV123`.

## Brand

From inspiredthinking.group (December 2026): Poppins, pink `#db1c97` (hover `#ff0099`), indigo `#180044` / `#170343`, purple `#7f30cc` / `#a850f4`, and the ITG logo. Poppins is self-hosted under the SIL Open Font License (`public/fonts/OFL.txt`).

## Layout

```
content/index.html        the page developers upload
public/                   login page, app.js, app.css, fonts, logo, SWA config
api/                      Azure Function: login, session, logout
tools/new-passwords.mjs   generate passwords for Azure
tools/dev-server.mjs      local preview
```
