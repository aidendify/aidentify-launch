# AIdentify Launch plan

AIdentify Launch is a separate product on this codebase. The brand stays AIdentify. The first thing a customer does is describe a business and get a website. The existing agent engine stays in the repo and shows up as the AI Team upgrade.

## Done in this MVP

1. **Landing page.** `/` is a short page in the style of a prompt-first builder: one box ("Describe your business or idea"), a template gallery, and three steps. No prices, no "free", no developer jargon. Footer line: Powered by Intelligence IT.
2. **Prompt to website.** Sign up, type or speak a description, pick a template, preview, chat edits ("change the headline", "add a gallery"), version history, publish. Generation is template-first. One completion fills the copy, the result is cached, and a monthly cap stops further calls. With no platform key, or when the cap is used, a local draft still builds the page.
3. **Hosting.** A published site is served at `<slug>.<PLATFORM_DOMAIN>` from the Host header, and at `/s/<slug>`. Unknown subdomains 404.
4. **Custom domain.** The dashboard shows CNAME (www or a subdomain) and A/ALIAS (apex) records, then checks DNS. Attaching the name waits for owner approval. `lib/launch/domains.js` is the adapter: Vercel Domains API when `VERCEL_TOKEN` and `VERCEL_PROJECT_ID` are set, a Cloudflare for SaaS stub, otherwise manual DNS. Hostname checks reuse `hostOf` in `lib/agency.js`.
5. **Website agent.** Kind `website` inside the orchestrator, with tools to build, edit, publish, and connect a domain. Publish and domain changes write the existing approvals queue (`as_appr`) and run only after approve.
6. **CRM v1.** Ported from the AaaS v2.7 CRM snapshot into `lib/crm` (relational schema, businesses, pipeline, outreach caps, inbox, booking forms, signed webhooks, SSRF guard, `crm.html`). A live site's contact form creates a CRM business tagged `website-lead` and a row on the Launch dashboard. Tests in `test/crm-*.test.mjs` are unchanged and run against Postgres.
7. **Dashboard and plans.** Projects home, builder, dashboard, settings, CRM, and AI Team share one dark workspace. Industry packs from `lib/clinic-packs.js` open for every account while `AI_TEAM_UNLOCKED` is true (the default). Set it to `false` and the lock returns. Upgrade stays a Razorpay test stub (`rzp_test_` only, `charged: false`). Classic industry screens and Bot Mode stay in the app.
8. **Platform AI.** Launch completions use the server key and ignore a customer key. Pricing copy no longer tells customers to pay a provider directly.

## Stubbed or not wired to a live account

- **Vercel domain attach** is implemented but only runs when the token and project id are in the environment. This repo has no token.
- **SSL** is recorded as pending/active from the Vercel response, or left to the host. This app does not issue certificates itself.
- **Cloudflare for SaaS** returns a stub and does not create a custom hostname.
- **Razorpay** creates a test order id and flips the plan. It does not call Razorpay and does not charge.
- **Speech** uses the browser Speech Recognition API when the browser has it.
- **One site per account** in this MVP.
- **The older clinic wizard** still contains the legacy key screen for the AI team workspace. Launch's own pages do not ask for a key. The agent engine is still there.

## Next

- Point `PLATFORM_DOMAIN` at a real wildcard DNS record and turn on the Vercel adapter in the Launch project.
- Put `CRM_DATABASE_URL` on Neon (the local default is PGlite under `data/`, which is not durable on Vercel).
- Replace the Razorpay stub with a test-mode checkout that confirms a signature before the plan changes.
- Finish the Cloudflare custom hostname adapter behind the same `attachDomain` function.
- Let one account hold more than one site.
- Hide the legacy key screen inside the AI team workspace once every agent path uses the platform key and the cap.

## Demo

See `docs/LAUNCH-DEMO.md`.
