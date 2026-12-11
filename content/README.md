# Upload the pages here

Each page is one HTML file in its own folder. To update a page, replace its `index.html` with the new export and commit it to `main`. That's all. The site redeploys in about two minutes.

| File                              | Who sees it                         |
|-----------------------------------|-------------------------------------|
| `exec-summary/index.html`         | Exec team and Singulier             |
| `status-update/index.html`        | Exec team and Singulier             |
| `customer-archetypes/index.html`  | Exec team and Singulier             |
| `process-maps/index.html`         | Everyone, split by account          |
| `opportunities/index.html`        | Exec team and Singulier             |

Keep the file name `index.html`. If a folder has no `index.html`, that page shows "Not published yet".

## Process maps

Keep one `<section class="acct" id="acct-…" aria-label="…">` per account, as in the current file. A new account appears automatically for the Singulier and Exec team passwords. To give a vendor access to it, ask the site owner to add a password for it in Azure.

## Exec pages

Any HTML page works as it is, scripts included: tabs, sorting, filters and charts all run. Each page runs in its own sealed frame, so it cannot break the site or other pages, and the site never needs changing when a page changes.

A few limits, for security:

- **The page cannot load data from elsewhere** (`fetch` or similar is blocked). Put the data inside the file.
- **Scripts, styles, images and fonts** can be inside the file or come from `https://` links (for example a chart library from a CDN). Inside the file is safer and always loads.
- **The page cannot store anything** between visits (no `localStorage` or cookies).
- Links to other sites open in a new tab. Links to `#headings` on the same page work. If the page scrolls itself to the top (for example when switching tabs), the site scrolls with it.
