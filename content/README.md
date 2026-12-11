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

Any self-contained HTML page works. Its styles are kept as they are. Some limits apply, for security:

- **Scripts do not run.** Tabs, charts or filters that need JavaScript will not work. Use plain HTML and CSS; `<details>` expand/collapse works. Draw charts as inline SVG or embed them as images.
- **Images and fonts must be inside the file** (inline SVG or `data:` images). Links to images or fonts on other sites will not load.
- Links to other sites open in a new tab. Links to `#headings` on the same page work.
