# ITG account maps

A password-protected site on Azure Static Web Apps. There is no username. Each password shows different accounts:

| Password   | Sees                                                        |
|------------|-------------------------------------------------------------|
| Singulier  | Exec pages and every account map, with the top nav bar      |
| Exec team  | Exec pages and every account map, with the top nav bar      |
| Costa      | Costa only (no picker, no nav bar)                          |
| John Lewis | John Lewis only                        |
| Dunelm     | Dunelm only                            |
| Essity     | Essity only                            |

![Login screen](docs/login-desktop.png)

Exec users get a fixed bar at the top with five pages: **Exec summary**, **Status update**, **Customer archetypes**, **Process maps** (the account maps with the full account picker) and **Opportunities identified**.

## Updating the content (developers)

Each page is one HTML file in its own folder under `content/`. Replace the file and commit it to `main`. Nothing else. The GitHub Action deploys it in about two minutes. See `content/README.md`.

```
content/exec-summary/index.html
content/status-update/index.html
content/customer-archetypes/index.html
content/process-maps/index.html     account maps (required)
content/opportunities/index.html
```

## Adding or changing a password

No new Azure token is needed. The deployment token is already a GitHub secret and is unaffected. Passwords live in one Azure setting, `ITG_PASSWORDS`.

1. Make a password for the new entry (this changes nobody else's):
   `node tools/new-passwords.mjs --one "Exec team" --exec`
2. Azure portal → the Static Web App → Settings → Environment variables → edit `ITG_PASSWORDS`.
3. Paste the printed entry inside the closing `}`, keeping the comma before it. Save.

Each entry is `"<name>":{"password":"…","accounts":"all" or ["<account id>"],"exec":true}`. `"exec":true` adds the exec pages and nav bar; leave it out for vendors. Account ids are the part after `acct-` in the page (`costa`, `jl`, `dunelm`, `essity`).

The Singulier entry needs `"exec":true` added too, or Singulier will keep seeing the maps only.

`node tools/new-passwords.mjs` with no options regenerates every password and the session secret, which signs everyone out. Use it only to rotate everything.

## Activity log (Singulier only)

The Singulier login has an **Activity** item at the end of the top bar. It lists every sign-in, return visit, sign-out and wrong password, newest first, with:

- date and time (UK time), who, and what happened
- IP address, approximate place (city or country) and network provider
- browser, operating system and device type, plus browser time zone, languages, screen and window size, touch support, CPU cores, memory and connection type

It has a "Last seen" card per login, a search box, filters (who, event, country, date range), row details and CSV export. Singulier's own visits are hidden unless "Include admin" is ticked.

It does not use hidden fingerprinting (canvas, WebGL, audio or font probing). The login screen tells people that sign-ins are logged.

### Switching it on (one-off, in Azure)

1. **Storage:** create a Storage account (Standard, LRS, UK South is fine). Under **Security + networking → Access keys**, copy a **Connection string**.
2. **Settings:** in the Static Web App → **Settings → Environment variables (Production)**, add:

   | Name | Value |
   |---|---|
   | `ACTIVITY_STORAGE` | the connection string |
   | `IPINFO_TOKEN` | optional: a token from ipinfo.io, for places |
   | `ACTIVITY_RETENTION_DAYS` | optional: default 365 |

3. **Admin flag:** in `ITG_PASSWORDS`, add `"admin":true` to the Singulier entry, for example `"Singulier":{"password":"…","accounts":"all","exec":true,"admin":true}`.
4. Click **Apply**.

The table (`itgactivity`) is created on first use. Without `ACTIVITY_STORAGE`, nothing is recorded and the Activity page says so. Sign-in works either way.

**Places:** IPinfo's free Lite plan gives country and network only. City and region need IPinfo's legacy free plan or a paid plan. Locations from IP addresses are approximate and may show a VPN's or mobile network's location instead of the person's.

**Privacy:** this records personal data about people at client companies. Check the wording of the login notice, the retention period and the need for a privacy notice with whoever handles data protection at Singulier.

## How it works

- `public/` is the only thing served as files: the ITG login page, styles, fonts and logo. It contains no account content.
- `api/` is an Azure Function (included free with Static Web Apps). At deploy time the workflow copies the `content/` pages into it, so they are never public files.
- On login the function checks the password and returns only the accounts (and, for exec users, the exec pages) that password may see. Nothing else reaches the browser.
- Exec pages are served whole from `/api/page/<page>` to signed-in exec users only, and shown in a frame. Their own scripts run, but sandboxed: the browser gives each page a throwaway origin, so it cannot read the session, call the API or reach the site around it. The function adds a small script that reports the page's height so the frame fits.
- A signed, HttpOnly session cookie keeps people signed in for up to 12 hours or until they close the browser. **Sign out** ends it.
- Passwords are not case-sensitive.
- Failed attempts are limited to 5 per 15 minutes per IP address, and 60 per minute overall, with a short delay on each failure. This is what makes 6-character passwords workable.

## Brand

From inspiredthinking.group (December 2026): Poppins, pink `#db1c97` (hover `#ff0099`), indigo `#180044` / `#170343`, purple `#7f30cc` / `#a850f4`, and the ITG logo. Poppins is self-hosted under the SIL Open Font License (`public/fonts/OFL.txt`).

## Layout

```
content/<page>/index.html the pages developers upload
public/                   login page, app.js, app.css, fonts, logo, SWA config
api/                      Azure Function: login, session, logout
tools/new-passwords.mjs   generate passwords for Azure
tools/dev-server.mjs      local preview
```
