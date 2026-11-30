# Website builder (the "Website" tab)

Customers type what their business does, get a full website in ~15 seconds, edit it visually or with AI, add landing
pages, publish for free and connect their own domain. Leads from every page land in the CRM; the Front Desk chat sits
on every page.

Open it at **/website** (inside the dashboard: `/website?embed=1`). Decision record: why we built our own instead of
GrapesJS / Puck / Webstudio is in the PR description and `/workspace/website-builder/RESEARCH.md`.

## How it works

| Part | File | What it does |
|---|---|---|
| Page model | `lib/sites/schema.js` | site → pages → sections (14 types) → props. Every write is cleaned: no HTML, no `javascript:` links, https images only. |
| Templates | `lib/sites/templates.js` | clinic, dental, salon, coach, real estate, agency, local. Used for "start from a template" and when AI is off. |
| AI | `lib/sites/ai.js` | One build-tier call writes the whole site as JSON; small calls edit one section, a whole page, or create a landing page. Runs inside the user's AI context, so hosted accounts pay in credits through the ledger. |
| Rendering | `lib/sites/render.js` | Static HTML with inline CSS (~30 KB), Google Font per theme, lead form, themed chat launcher, WhatsApp button. Edit mode adds click-to-edit hooks. |
| Storage | `lib/sites/store.js` | Key-value rows in the app DB: `as_wb_idx:`, `as_wb_site:`, `as_wb_ver:` (25 versions), `as_wb_pub:` (published HTML), `as_wb_slug:`, `as_wb_host:`. |
| Domains | `lib/sites/domains.js` | Self-hosted mode (no Vercel API): shows the DNS records that point at our server (`SITES_SERVER_IP`, `SITES_CNAME_TARGET`), checks DNS ourselves, binds the host when it points at us. |
| Routes | `lib/sites/routes.js` | `/api/sites…` (signed in), `/s/<slug>[/<page>]`, `/api/site-host/<page>`, `/api/sites/public/lead`. |
| Host routing | `middleware.js`, `server.js` | On Vercel the routing middleware, on our own server `server.js`: any host that is not the app (APP_URL, APP_HOSTS, this project's `*.vercel.app`) is served the site bound to it. `server.js` uses the same rule. |
| UI | `website.html`, `website.js`, `website.css` | Prompt screen, editor (AI / Sections / Pages / Style / SEO / Domain / History), publish dialog. Uses the shared `theme.css` tokens. |

## API (signed in)

`GET /api/sites` · `POST /api/sites {prompt | template}` · `GET|PUT|DELETE /api/sites/:id` · `GET /api/sites/:id/preview?page=&edit=1` ·
`POST /api/sites/:id/section/ai {pageId, sectionId, instruction}` · `POST /api/sites/:id/page/ai {pageId, instruction}` ·
`POST /api/sites/:id/section {pageId, type, index}` · `POST /api/sites/:id/pages {prompt | blank,title}` · `DELETE /api/sites/:id/pages/:pageId` ·
`POST /api/sites/:id/restore {versionId}` · `POST /api/sites/:id/publish` · `POST /api/sites/:id/unpublish` ·
`POST|GET|DELETE /api/sites/:id/domain`.

## Cost

A full site is one build-tier call: ~1,000 tokens in, ~3,400 out. On Claude Haiku 5.5 that is about $0.0018, i.e.
**~0.5 credits (₹0.50)** at ₹1/credit with the 3× markup. A section edit is ~0.1 credits, a landing page ~0.3.
If the router falls back to Haiku 4.5 a site costs ~3.2 credits.

## Turning on custom domains (self-hosted, one-time, Phani)

No Vercel token and no Vercel Domains API. See `DEPLOY-AWS.md`.
1. Run the app on our own server (EC2/Lightsail/VPS) with `deploy/vps/` (Docker Compose: Postgres + app + Caddy).
2. Set `SITES_SERVER_IP` (the server's public IP) and, optionally, `SITES_CNAME_TARGET` (e.g. `sites.<brand>.in`).
   Until they are set, the Domain tab says "Custom domains open soon".
3. Customers add the shown records (A `@` → IP, CNAME `www` → target). Caddy issues HTTPS on demand; it asks
   `GET /api/sites/tls-ask?domain=` first, so only hosts bound to a live site get certificates.
4. Free sites are always at `/s/<slug>`. `SITES_DOMAIN` (wildcard subdomains) is optional, for later.
5. If the app gets its own domain, set `APP_URL` to it or list it in `APP_HOSTS`.
