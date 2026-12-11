# Daftari — web app

Static site (no build step). `index.html` is at the repository root.

| Path | Purpose |
|---|---|
| `index.html` | App page |
| `manifest.json` | PWA manifest (name, colours, icons) |
| `sw.js` | Service worker (offline use) |
| `netlify.toml` | Netlify settings (headers, caching) |
| `favicon.ico` | Browser tab icon |
| `icons/` | App icons (1024, 512, 512-maskable, 192, 180) |
| `css/`, `js/` | Styles and scripts |
| `fonts/` | Local fonts (no external requests) |
| `vendor/` | Libraries: Excel, OCR engine, grade template |

Server address: `js/license.js` → `serverUrl`.
After editing files without a `?v=` suffix, bump `VERSION` in `sw.js`.
