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
| Domains | `lib/sites/domains.js` | Vercel Domains API: add (and `www` → apex redirect), read verification + recommended records, verify, remove. Manual DNS check without a token. |
| Routes | `lib/sites/routes.js` | `/api/sites…` (signed in), `/s/<slug>[/<page>]`, `/api/site-host/<page>`, `/api/sites/public/lead`. |
| Host routing | `middleware.js` | Vercel Routing Middleware: any host that is not the app (APP_URL, APP_HOSTS, this project's `*.vercel.app`) is served the site bound to it. `server.js` uses the same rule. |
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

## Turning on custom domains and free subdomains (one-time, Phani)

1. Vercel → Account settings → Tokens → create a token scoped to the **aidentify** team. Add env vars to the
   aidentify-launch project: `VERCEL_TOKEN`, `VERCEL_PROJECT_ID=prj_qvvw9bs7IqWPvFT0ikDNFjkMX8Lu`,
   `VERCEL_TEAM_ID=team_vXaaidtRPAqQjel5mioiPeBh`.
2. Hobby allows 50 domains per project and is non-commercial. For paying customers move the team to **Pro**
   (unlimited domains, soft limit 100,000).
3. Free subdomains: buy a short domain (e.g. `aidentify.site`), move its nameservers to Vercel, add `*.aidentify.site`
   and `aidentify.site` to the project, set `SITES_DOMAIN=aidentify.site`.
4. If the app itself gets a custom domain (e.g. `app.aidentify.in`), set `APP_URL` to it or list it in `APP_HOSTS`.
