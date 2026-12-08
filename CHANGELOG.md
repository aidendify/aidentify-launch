# Changelog

All notable changes to AaaS are listed here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/)
and the project uses [Semantic Versioning](https://semver.org/).

## 2.21.1 — 9 Dec 2026 (Antigravity QA fixes)

- Sign-in: typed email/password stay in the form after an error and while the page loads its settings.
- Bot Mode: the topbar avatar menu opens again, and there is a "Back to workplace" button.
- AI credits work in mock mode, and social drafts fall back to a sample draft when no AI key is set (instead of an error).
- KB build returns an empty "skipped" answer instead of a 503 when no AI key is set; Gmail App Password / key connectors can be connected from the Apps drawer.
- Website builder: delete a website from its home card or from the publish dialog (with a confirm).
- CRM: shows "Loading CRM…" / a clear error while checking sign-in; its Dashboard link goes to /dashboard.
- Dashboard shows the pricing plan picked on /pricing with a checkout link.
- Booking form grammar ("Book an appointment"), CSV singular/plural, Chief quick answers combine several questions in one reply, invoice guard; /Dental keeps working as a legacy path.
- /dashboard is now the main dashboard address; /studio, /projects, /account and /team redirect there. Browser requests to unknown pages get a branded 404 page.
- Remaining "AaaS" names in the Android and Windows apps are now "AIdentify"; landing-page chips include sample business names.
- New regression tests: test/human-qa-fixes.test.mjs.

## 2.21.0 — 8 Dec 2026 (COS-20)

- New owner-dashboard theme (`dashboard-theme.css`, loaded last by the owner app and Bot Mode): a CSS design-token layer, no feature, flow, label meaning or selector changed.
- Type: Plus Jakarta Sans for UI and headings, 15px base with a 1.25 scale, tabular numbers on figures.
- Palette: page #F6F7FB, cards #FFFFFF, quiet fill #F3F4F8, ink #101326 / #474D66 / #636A84, primary indigo #4F46E5 (hover #4338CA, soft #EEF0FF), success #0D7A55, warning #8F5200, danger #B42318; dark theme values included. Every text pair is WCAG AA (tested).
- Components: 14–20px radius, soft depth instead of hard borders, 40px buttons with one clear primary, bordered secondary and quiet danger (red text, tint on hover), focus rings, calmer tables (light header, row hover), soft-pill status badges, pill-highlighted sidebar item, tinted tiles inside cards, rounded funnel bars, business-hours rows laid out as a grid.
- Approvals: each draft is a card with a header (channel, who it goes to, status), the full message once in a readable box that grows to fit (no inner scroll, 15.5px / 1.65), Edit focuses the box, Save edit appears once you change something, Approve is the primary button and Reject is quiet danger; the [placeholder] warning sits above the message. Chief / Bot Mode approval cards now show the full draft message too, with Approve primary and Deny quiet.
- New test `test/cos20-theme.test.mjs`: theme shipped and loaded last, approval controls intact, AA contrast, and a browser smoke test that every page, a modal, the Chief panel and Bot Mode render without console errors at 1440px and 390px.
- Also in this release: the Dashboard "Payments due" tile uses the plural helper ("1 unpaid invoice").

## 2.20.5 — 8 Dec 2026 (COS-19)

- Dashboard › This week is one summary: the AI rewrite is shown only when it was written from the same live counts, so it can no longer show different numbers under the first paragraph.
- One plural helper (ChiefGuard.countOf / pluralWord): "1 enquiry", "1 unpaid invoice", "2 people" in the summary, Chief's opener, the records answers and the Billing tiles.
- A lead's source is the same in Front Desk and CRM (the enquiry's channel, e.g. Referral or Other), also for older records once they are touched.
- Front Desk's WhatsApp hint follows the real state: where WhatsApp by QR is not available it says "coming soon", like Settings.

## 2.20.4 — 8 Dec 2026

- #8 / re-test F: Settings › Usage for included-AI accounts lists jobs by name (Chief reply, Knowledge search, Website build…), shows times in IST, and the rows add up to the monthly total ("Other jobs" covers the rest).

## 2.20.3 — 8 Dec 2026

- #23: the live "Chief is reading your message" step is written before the records are read, so the who-is-working line shows in about a second (was ~4 s to the first step). Full Chief reply for the Ravi enquiry measured at 8.3–9.0 s on staging (was 24.7 s).
- Re-test B: a real-estate account keeps a non-property ask ("demo of AI agents for IT security") as Looking for, instead of "Not collected yet".
- #9: the WhatsApp QR notes no longer mention Vercel or serverless hosts.

## 2.20.2 — 8 Dec 2026 (fixes found in the staging re-test)

- Re-test A: the quick-start step keeps the typed business name, phone, services and city after an error; names with digits ("S&S Realty 99") are picked up from the idea.
- Re-test C: Chief has a draft_message tool. A WhatsApp, SMS or email to a person on file becomes ONE item in Approvals (chat card and Approvals page are the same item; approve or deny in either place). Drafts with [placeholders] are sent back to Chief to fill from the records.
- Re-test E: "add / new enquiry / update" requests never go to the instant records answer, so a bad phone gets a real failure message.
- Re-test F: Settings › Integrations no longer mentions serverless hosting, Vercel, WHATSAPP_QR or Composio; WhatsApp reads "coming soon".

## 2.20.1 — 8 Dec 2026 (QA pass follow-up)

- #5: checked that adding a lead sends nothing. The only automatic sends are workflow steps the owner explicitly sets to auto (default: wait for approval). Test added.
- #10: Settings › AI & API key is labelled "Optional, advanced"; the full model list sits behind an "Advanced: show every model" tick (12 popular models by default).
- #11: Bot Mode › Apps opens on a short list of small-business apps (Gmail, Google Calendar, Google Sheets, Instagram, Facebook, WhatsApp, Razorpay…) with "Browse all apps" behind it. No env-var note for customers.
- #14: real accounts no longer get the sample pack's city (Hyderabad). The quick-start step shows a City field (prefilled only from the owner's own words) and the dashboard shows "Add your city" until one is set.
- #15: "Continue with Google" carries the industry page it was pressed on (e.g. /Realestate) and returns there; the quick start keeps that industry instead of "Small business".
- #9 leftovers: removed "Composio › Auth Configs" and "(Composio)" wording from customer screens; the Google-not-configured message no longer names env vars.
- Business-name hint now says numbers and & . - ’ are fine.

## [Unreleased]

## [2.20.0] - 2026-12-08

QA pass of 8 Dec 2026.

- Chief can add a lead with the same fields as "+ New enquiry": name and phone (any Indian format), email optional, role, company, interest and the requested time. The source defaults to Other and free text such as "came by referral" maps to an allowed value. The same phone again updates that lead, never a duplicate. Chief can also book a meeting and create a real invoice with the UPI ID from Settings (or asks for it). Errors come back as short sentences, never raw JavaScript errors.
- Chief's reply is checked against what actually happened before it is shown: no "saved / booked / done / sent / added" unless that action returned a record. Failures are named, with "Nothing else was changed". Another agent's work is only reported when its own result confirms it.
- One approvals queue: drafts from Chief, Bot Mode and any agent show on the Approvals page and in its badge. Deciding in either place updates the other within seconds.
- Drafts with [placeholders] can't be approved (warning shown). Chief fills names and contacts from the account, never invents phone numbers or emails, and checks hashtags against place names.
- "Always allow" is gone from approval cards. Auto-approve is off by default and is switched on per action in Settings › Auto-approve, with an explicit tick.
- Settings: no developer notes or env names for customers; with AI included there is no key step, no model names and no dollar costs, and Usage tells one story.
- Onboarding: business names may contain digits and & . - ' ; a service from another industry is a soft warning, not a block; tapping a chip no longer moves the layout.
- Bot Mode and the admin frame get the session by postMessage from the owner app: no token or email in any frame URL.
- Industry wording: no dental terms (recall, no-shows) on other industries, no "Bookings booked today" or "every lead and lead".
- One name: Chief. Agent counts come from the same visible list everywhere.
- Social wording matches the real behaviour: nothing is published until you approve; approved posts go out through the connected account on their date.
- Manual enquiries read requirements, budget and the requested time from "What they asked"; follow-up drafts use the lead's details. Phone numbers show as +91 90000 00001.
- Chief shows who is working while it thinks. Approvals edit box is full width and grows. Scheduled work can repeat daily or weekly.

## [2.19.5] - 2026-12-02

- A website draft's hours stay on that draft. They are never written to Settings, Front Desk, the booking grid or the chat on another site. Account hours change only when the owner edits them in Settings or Front Desk. Chat on a published site answers from that site's Contact hours.
- Settings › Services treats a comma between digits as a thousands separator ("Laser hair removal - ₹3,000, Acne treatment - ₹1,500" is two services, not four). The "Prices for your services" dialog no longer opens for leftover fragments such as "000" or "500". Opening the account repairs those junk rows in the Services field.
- The dashboard weekly summary is one complete text and uses the same bookings-this-week count as the tile, so it no longer says "2 bookings" and then "had 0 bookings", and it is not cut off mid-sentence.
- Describing a website twice in a short time (a double click or a repeated submit) returns the draft already started, instead of creating a second copy.

## [2.19.4] - 2026-12-02

- Admin can search a customer by email or published site slug and delete the account (and its websites) after typing the email to confirm. Used to take leftover smoke accounts and their /s/ pages offline.
- Describe it: when the description names a different business or locality (e.g. "Sunrise Yoga Studio in Jubilee Hills, 6am-8pm daily" on a clinic account in Banjara Hills), every fill path — the contact section, the footer, body copy, and the post-generation pass — uses the description. Hours that were sitting in the profile Address ("Banjara Hills, Hyderabad. Open 10am-8pm Mon-Sat") never appear on that site's address line. A locality in the same city still counts as a different place.
- Business hours are a real Settings field (per-day open and close). They are prefilled by parsing hours in the Address, Front Desk or a matching site's Contact text, and they are the single source for the booking grid, the website chat and new sites. The booking form never silently uses 09:00–19:00: if hours were inferred, it says so; if nothing is set, it shows an editable starting point. "What time do you open on Sunday?" and "Are you open at 7pm?" are answered from these hours.
- Saving Settings services or the Catalogue updates the website chat immediately (the catalogue is read live at chat time, not baked in at publish). The Settings Services field keeps prices visible after save, e.g. "Facial - ₹1,500".
- The dashboard "This week" summary uses the same bookings-this-week count as the new "Bookings this week" tile, so the numbers stay in sync as bookings are added.

## [2.19.3] - 2026-12-02

- One source of truth for opening hours: the hours the owner set in Front Desk, else the Contact hours of their website, never a default. The website chat, the booking slots and the dashboard all read it, "Can I book Saturday 11am?" gets an honest answer (open or closed, with real nearby times), and with no hours set the chat says the team will confirm timings. Changing hours in Front Desk updates the website's Contact section; publishing a site with hours updates Front Desk.
- The chat captures the visitor's name and phone ("I'm Priya, 9000054321", +91 and 0 prefixes), the lead row shows them instead of "Website visitor", and the AI never asks again for what it already has. Chats from before this version are repaired once. Booking a lead with no phone asks for the phone inline instead of failing; drafts say "Hi there" (never "Hi Website,") and "make a booking" (never "book a booking").
- Services saved in Settings with prices (₹1,500, Rs. 800/-, "- 2000") flow into the Catalogue, on save and, for existing accounts, on load, so the chat can quote them.
- Describe it: when the description names a different business, place or kind of business than the account profile, the description wins and the profile's phone, address and hours are not used (placeholders instead). Hours written in the description are used. Yoga, gym and fitness studios get the coach/wellness template.
- Dashboard "This week" summary uses the real business name; the "catalogue is empty" banner and the booking form read the same list.

## [2.19.2] - 2026-12-02

- Website chat AI is on by default (new and existing business accounts): it answers from the business profile, services and prices, hours and open booking times, offers to book or takes a name and phone, and hands over to a person when unsure. It only replies inside the chat; WhatsApp/SMS/email still need approval. Billed in AI credits; with no credits the visitor gets the polite hand-off line. Owners can turn it off in CRM › Inbox.
- No invented claims on generated websites: no made-up stats, years, ratings, testimonials, awards, prices, emails, phones or addresses. Only the owner's own data (profile phone, email, city/address, services and prices). Testimonials start as marked placeholders that the editor shows and the published site hides. Sites made earlier are cleaned once on their next publish (a version is kept). The hero no longer shows a fixed "4.9 rating".
- Website chat and lead-form visitors become real people on file (CRM, bookings, invoices), so Draft message / Draft follow-up work ("Hi Priya", or "Hi there" when no name yet). Names and phones typed in the chat update the contact; "Looking for" is filled from the chat.
- CRM › Inbox shows the website chats (AI answers marked). CRM › Pipeline shows this business's leads in industry stages (New enquiry, Contacted, Booked, Visited, Follow-up); website leads start in New enquiry.
- New booking › Who lists people on file and open leads. Booking times follow business hours (default 9 am – 7 pm, Mon–Sat).
- Services typed with a price ("HydraFacial ₹3000") go into the Catalogue; services without a price ask for one after saving.
- Onboarding: no fake 9000000000 phone (left blank, never on a site); the quick step takes business name, phone (optional) and services, prefilled from the idea.
- The "Other" workspace lives at /dashboard (/Other still opens it). /start title is neutral and the sign-in form paints without waiting for a fetch. Lead-form button label fixed ("[object Object]"). The product tour shows once per user. "book a booking" now reads "make a booking".

## [2.19.1] - 2026-12-01

- Old AaaS pages retired: /waitlist, /early-access and /v1 open sign-up; /white-label opens the Agency plan on /pricing; /v2 opens home. The pricing footer no longer links them.
- /pricing: prices and credits come from lib/pricing.js only; no developer note; no "Free forever" (the free plan is 50 credits to start, no card); FAQ says the same.
- Sign in and Get started open a neutral /start. The workspace is picked from the idea after sign-up (a salon idea opens /Studio). With no idea nothing is asked and the account starts as a Local business. Industry tiles show names, not paths.
- "Explore the sample business" is hidden on Vercel production (kept locally and on previews).
- Favicon (all sizes, apple-touch) and a 1200x630 link-preview image with Open Graph and Twitter tags on home and pricing.
- Public copy: AIdentify instead of AaaS, no em-dashes, no model vendor names (privacy says "the AI providers we use"); sample agency name is neutral.

## [2.19.0] - 2026-12-01 — Team-first sign-up, cheaper AI, web search that works on Vercel

### Changed
- **The home page asks for the business, not just a website:** "Describe your business. Get your AI team." The
  placeholder and example chips ask what they want help with (front desk, CRM follow-ups, social media, website).
- **Onboarding is one optional screen.** Sign-up (email, or Google when it is turned on) logs you straight in. Then one
  screen: the business name (read from your idea) and the type of business (guessed from your idea, changeable). Skip
  is fine; everything else has defaults you can change in Settings.
- **After sign-up you land on the Dashboard, not the Website tab.** The website builds in the background with a
  progress bar ("Your website is building…") and cards for Front Desk, CRM, Social Media, Chief and Bot Mode. When it is
  done the card says "Your website is ready" with a **View website** button.
- **Header:** the Industry dropdown and the loose "Dark mode" and "Sign out" rows are gone. A round profile button
  beside the switch opens your name and email, Light/Dark mode, Settings and Sign out. The industry is shown in
  Settings › Business profile.
- **One switch, one place:** "Bot Mode" on the Dashboard; inside Bot Mode it says "← Dashboard" and takes you back.

### Fixed
- **AI credits drained fast (about 22 of the 50 free credits in the first session).** The builder was not the cause
  (a site cost ~0.5 credits). Opening Bot Mode for the first time wrote a knowledge base for each of the 5 agents, and
  those prompts were sent to the expensive model (Claude Sonnet, ~4 credits each) because they contain words like
  "step-by-step". App-made prompts now never use the expensive model, the knowledge bases use Gemini 2.5 Flash-Lite,
  and a long Chief system prompt no longer counts as a "long conversation". A first session now costs ~1.5 credits.
- **Website builder uses Gemini 2.5 Flash-Lite** (about half of Claude Haiku 5.5): a full site ~0.25 credits, a
  section edit ~0.03. Claude Haiku stays the fallback. `SITE_MODEL` overrides it.
- **Chief's web search returned a 403 on Vercel.** DuckDuckGo blocks cloud servers. Search now falls back to
  Perplexity Sonar through OpenRouter (billed like any AI call, ~1.5 credits a search).
- **Chief's browser on Vercel** now says plainly that the live browser runs on our own server, instead of a closed
  browser with an "Open browser" button that fails.

## [2.18.0] - 2026-12-01 — Website builder in the dashboard, UPI payments, legal pages, self-hosting

### Added
- **The real website builder lives in the dashboard's Website tab.** The idea typed on the home page opens it and
  builds the site straight away. Publish free at `/s/<your-site>`, add landing pages, edit any section with AI.
- **Website leads and chats reach the dashboard.** A form sent on a published site shows in CRM › People and Front
  Desk; a new chat on the site shows in Front Desk as "Website chat".
- **UPI payments (no Razorpay yet).** `/checkout` shows a UPI QR code and an "Open UPI app" link with the amount and a
  unique reference. The customer types the UTR; the payment waits as pending. **Admin › Payments** approves or rejects
  it; only approval adds the plan or the credits. If `UPI_VPA` is not set, the page says "UPI payments are coming soon".
- **Privacy policy, Terms and Data deletion pages** (`/privacy`, `/terms`, `/data-deletion`), linked in the footer
  and at sign-up.
- **Self-hosting:** `server.js` runs the whole app as a plain Node server with the same host routing, plus a
  `Dockerfile`, `deploy/vps/` (Docker Compose with Postgres and Caddy for automatic HTTPS) and `DEPLOY-AWS.md`.

### Changed
- **Pricing is tiered everywhere:** Free ₹0 (50 credits), Standard ₹499 (500), Premium ₹1,499 (2,500), Agency ₹4,999
  (5 workspaces, 5,000), all + GST. The single plan stays in `pricing.js` but is hidden. Paid plans now need an
  approved payment; nobody can pick one for free.
- **Custom domains are self-hosted:** the Domain tab shows DNS records that point at our server. No Vercel API.
- Published sites show one chat bubble; the WhatsApp link moved inside the chat.
- New visitors are no longer asked for an AI key during setup when AI credits are on, and the product tour and Chief
  tip no longer cover the builder.
- The test "recharge" button only works in local development, never on the live site.


## [2.17.0] - 2026-11-29 — One dashboard, one theme, a new home page and pricing page

### Added
- **New home page.** `/` is a prompt-first page: one box ("Describe your business or idea"), example chips, how it
  works, features, industry templates and FAQ. The idea is saved, the visitor signs up, and the dashboard's **Website**
  builder starts building from it straight away. Chief gets the same idea so it can suggest next steps. Voice input
  ("Speak") still works.
- **Pricing page** at `/pricing`. Every plan, price, credit amount and recharge pack comes from one `PRICING` block in
  `pricing.js`, so changing prices is a one-file edit. Recharge packs match the in-app ones (₹199 = 200, ₹499 = 550,
  ₹999 = 1,200 credits; ₹1 = 1 credit).
- **Admin inside the dashboard.** Platform staff (admin and pricing roles) who sign in at `/Aesthetic` now get an
  **Admin** section in the same dashboard, with tabs for Overview, Customers, AI credits (with the routing table and
  credit price), Quote requests, Plans & pricing, Agents & usage, Support, Team & roles and Settings. The pricing role
  sees its four tabs only.
- **Dark mode switch** in the dashboard sidebar. Light is the default.

### Changed
- **One global theme** (`theme.css`, see `docs/DESIGN.md`): the same colours, Geist and Inter fonts, buttons and cards
  on the home page, pricing, sign-in and sign-up, the dashboard, Admin, CRM, Settings and the setup and waitlist pages.
  The old black look is gone; dark mode is the dark version of the same theme.
- **Simpler AI credits screen.** A big balance, the recharge packs right under it, a short "Recent use" list, and the
  model picker tucked under "Choose the AI model (optional)".
- `/app` on its own now opens the dashboard. It is only used for the Bot Mode frame (`/app?bot=1`) and the Admin tabs
  (`/app?embed=admin&tab=…`).
- Website builds run in the customer's AI context when AI credits are on, so they are routed as a "build" and paid in
  credits.

### Fixed
- `/api/branding` no longer returns a 500 when the page is opened on `localhost` or a bare host name.
- The CRM search box and the Chief button use the theme in dark mode.

## [2.16.0] - 2026-11-29 — Auto mode picks the cheapest model; AI credits with an admin dashboard

### Added
- **Auto mode (model router).** Each AI request is sorted into simple chat, image, website/agent work or hard
  reasoning, then sent to the cheapest model that can do it through OpenRouter: Gemini 2.5 Flash-Lite for chat and
  images, Claude Haiku 5.5 for websites and edits, and Claude Sonnet 5.5 only for hard reasoning. If a model fails or is
  rate limited, the next one in the list is tried. The routing table is a setting the admin can edit.
- **AI credits.** Hosted customers get 50 free credits at sign-up. Every AI call costs credits, worked out from
  OpenRouter's real cost × ₹93 × a 3× markup ÷ ₹1 per credit (all editable). At 0 credits AI stops with a friendly
  "recharge" message, and the balance never goes below zero, even with many calls at once. Settings › AI credits shows
  the balance, a model picker (Auto or a fixed model; pricier ones use more credits), recharge packs (test mode, no
  money moves) and the usage history.
- **Admin › AI credits.** Every customer's balance, credits and AI cost (₹ and $) this month, top models and last
  active, with Low / Empty flags. Totals for today and the month are shown against the OpenRouter key limit. Admins can
  grant or deduct credits, set a monthly cap, pause or resume AI for a user, and change the routing table and credit
  price. Every change goes in an audit log.
- **Per-user OpenRouter keys.** With a real OpenRouter provisioning key (`OPENROUTER_PROVISIONING_KEY`), each customer
  gets their own capped key: raised on recharge, disabled on pause, deleted with the account. A normal key is
  detected, and the app then uses one platform key plus the credit caps. See `ROUTER_AND_CREDITS.md`.

### Changed
- Claude Sonnet is no longer the default OpenRouter model. The default is now Claude Haiku 5.5, and hosted accounts use
  Auto mode.
- Setup can finish on AI credits, without the customer's own key, when credits are on.

## [2.15.10] - 2026-11-26 — tests never upload pictures to a public image host

### Fixed
- `test/v2159.test.mjs` failed on machines with internet: with the tunnel off, the app uploaded the test picture to a
  free public image host instead of failing. While tests run, image hosts are now off too (unless a test points
  `IMAGE_HOST_URL` at its own fake host); the test also checks that no upload is attempted. The app is unchanged.

## [2.15.9] - 2026-11-26 — npm test passes on Windows and no longer waits on a tunnel

### Fixed
- `test/security.test.mjs` failed on Windows: it made its temp folder under `/tmp`, which Windows does not have.
  It now uses the system temp folder (all tests checked).
- `npm test` waited ~25 s on machines with cloudflared: the picture test opened a real Cloudflare tunnel. The tunnel
  is now off while tests run (`MEDIA_TUNNEL=on` turns it back on there); the app itself is unchanged.
- A cloudflared you installed yourself was never found (the app always used the npm copy) — a name clash from v2.15.7.

## [2.15.8] - 2026-11-25 — Coverage for Jenkins/SonarQube; `npm run users` JSON error fixed

### Added
- `npm run test:coverage` (c8): every test with coverage → `coverage/lcov.info`. `.c8rc.json`, `sonar-project.properties`
  (lcov path, sources/tests, coverage exclusions with reasons), `docs/JENKINS.md` (pipeline stages).
- 16 test files for the parts the tests did not reach (live apps, Settings API, boards, public pages, live readers,
  images/web search/app directory, WhatsApp QR rules, owner-app API, channels, Chief's tools and routines, accounts,
  Composio, agency staff, front desk and Chief-of-Staff rules, model providers). Server code: lines 81.8% → 89.7%,
  branches 69.5% → 72.6%; SonarQube's combined figure ≈ 77% → ≈ 83%.

### Fixed
- `npm run users` and the report views failed with "invalid input syntax for type json" when a saved record had half
  an emoji (text cut in the middle of 🎉). Saves are cleaned, the views read every record safely
  (`aaas_jsonb`), old records are repaired once (migrations 7–8), and `npm run users` brings the views up to date itself.
- Two tool calls in one model turn (e.g. two "remember"s) could overwrite each other's memory or routine change.
- Saving a group crashed when the workspace held an empty agent slot.

## [2.15.7] - 2026-11-20 — SonarQube report cleared

### Fixed
- All 124 slow regular expressions (S5852) replaced by linear helpers (`lib/text.js`) or rewritten; same answers,
  checked against the old patterns by `test/v2157.test.mjs`.
- Programs (git, sh, bwrap, cloudflared, powershell, bash) start from fixed system folders (`lib/bin.js`), not PATH.
- Random numbers from crypto; code-point sort compares; floating promises marked; `Number.*` helpers; duplicated
  branches, `=!`, control-character regex and regex precedence fixed; Dockerfile copies only what the server runs.
- `test/storage.test.mjs` expected 4 migrations; there are 6 since v2.15.5 (passes on real PostgreSQL 16 now).

## [2.15.6] - 2026-11-20 — browser starts on Windows, X picture, clearer db:setup errors

### Fixed
- App's browser (Take over, Open browser, X posting): Chrome → Edge → Chrome/Edge on disk → Playwright Chromium, real reasons shown.
- Post on X (free) copies the picture for Ctrl+V; Chief says which X way is used.
- db:setup shows the real connection error and the right hint.
### Added
- AIdentify Launch: prompt-to-website builder, template gallery, version history, publish on a subdomain, custom-domain DNS wizard (Vercel adapter, Cloudflare stub), Website agent approvals, CRM v1, and a dashboard with Website / CRM / AI Team plans.
- Platform AI for Launch customers, with a monthly cap. Customer-facing pricing copy no longer asks people to bring their own key.

## [2.15.5] - 2026-11-20 — PostgreSQL set up: accounts, sign-ins, records

### Added
- `npm run db:setup` (local) and `scripts/setup-postgres.sh` (EC2); PostgreSQL in docker-compose.
- Readable views `aaas_users`, `aaas_businesses`, `aaas_enquiries`, `aaas_leads`, `aaas_posts` (no secrets).
- `aaas_logins`: every sign-up and sign-in recorded. `npm run users` (list / CSV). Guide docs/POSTGRES.md.

## [2.15.4] - 2026-11-20 — Chief posting loop fixed, X through the app's browser

### Fixed
- Chief no longer loops creating images/approvals: `publish_social_post` = one post with its picture + one approval;
  approve publishes it; repeats return the existing post. Approved drafts publish whatever the wording, with the picture.

### Added
- X through the app's browser: sign in once in a live view (Integrations › X), approved posts go out with text +
  picture, link captured, picture checked (post deleted if missing). 10/day, 90 s apart. X app (API) still used first.

## [2.15.3] - 2026-11-19 — LinkedIn text + picture through Composio

### Fixed
- LinkedIn picture posts work through the Composio connection: LinkedIn's own steps over Composio's proxy (upload →
  AVAILABLE → post with media → read back → delete if the picture is missing). Composio's post tool is not used.
  Held with the reason when the picture can't reach LinkedIn; never text-only. Own LinkedIn app still preferred if set.

## [2.15.2] - 2026-11-19 — LinkedIn pictures through your own LinkedIn app

### Fixed
- LinkedIn posts carry the picture: LinkedIn's own upload → wait until ready → post with media → read back; a post that
  lost its picture is deleted and reported. Composio's LinkedIn post tool (drops pictures) is no longer used for them.
- Chief cannot attach LinkedIn pictures with Composio tools; picture posts go through approval and the app.
- LinkedIn text escaping (brackets no longer cut posts); hashtags stay clickable.

### Added
- Direct LinkedIn sign-in (`LINKEDIN_CLIENT_ID` / `LINKEDIN_CLIENT_SECRET`), optional `LINKEDIN_ORG_ID` for a company Page.

## [2.15.1] - 2026-11-19 — X direct connect, LinkedIn pictures, Engagement

### Fixed
- X connects with your own X app directly (`X_CLIENT_ID` / `X_CLIENT_SECRET`, OAuth 2.0 + PKCE), on localhost and the domain.
- LinkedIn posts carry the picture: uploaded as a Composio file and attached by the app itself. Never text-only.
- Composio tools called by the AI get real picture files instead of links (Facebook / Instagram).

### Added
- X posting with the picture, replies, mentions and keyword search (`lib/social.js`).
- Social Media › Engagement (`lib/engage.js`): drafted replies to comments, auto-reply rules, leads from comments into
  Enquiries and follow-up, comments on other business posts (X / LinkedIn) capped at 10 a day.

## [2.15.0] - 2026-11-18 — fixes from the 18 Nov test round (issues.pdf), X free posting

### Fixed
- Approvals: several posts approved at once are all kept; no more "approval no longer exists" (per-account queue, `lib/appr-store.js`).
- Chief keeps an attached picture across the conversation and never asks "which image".
- Posts are never text-only: 3 image models, then a locally designed card.
- Chief no longer opens a browser sign-in for a social network connected through Composio.
- Mobile numbers: exactly 10 digits (6–9 start) on every field and every server endpoint.
- X: free one-tap *Post on X* for every approved post (no X app needed); Connect explains instead of showing X's error; automatic posting uses the owner's own X app (paid by X, ~$0.015/post).

### Added
- Approve a post = publish now in the background (or on its date); per-network result and links on Social Media; Publish now / Try again.
- Integrations notes for Facebook's "Published by" label and X developer app setup.

## [2.14.0] - 2026-11-17 — fixes from the Monday test round (Issues on Monday.pdf)

### Fixed
- Sign-in: one show-password eye (the browser's own eye is hidden on every page).
- Settings: Business phone and Toll-free accept exactly 10 digits (a pasted +91 number becomes its 10 digits).
- Composio "Invalid redirect URI": the server's APP_URL was `http:https://…`. The app now corrects such typos at start-up, logs the fix, and explains it if Composio refuses. The same broken address made post images unreachable (LinkedIn text-only, Facebook/X failing).
- Approving a draft now really sends it: WhatsApp from the owner's own number (QR), else the paid WhatsApp API, else email from the owner's Gmail. Each draft says beforehand where approving sends it, and afterwards "✓ Sent" or exactly why not.
- Delete my data asks in a pop-up first, and also removes the deleted drafts' approval requests.
- CSV import: accepts everyday column names (Customer name, Mobile number, Email ID…), semicolon/tab files, explains Excel-shortened phone numbers, then opens CRM with the result.
- The same mobile number in a new enquiry is warned ("This mobile number already exists: …") with Open lead / Add to their record.
- Invoices refuse absurd amounts (over ₹10 crore or 1000 units).
- Chief opens instantly (loaded in the background) and answers "enquiries", "drafts", "unpaid invoices" from records.

### Added
- Billing: Edit for unpaid invoices, several lines per invoice, and a UPI QR & link window (QR with amount and invoice number, Open in UPI app, Copy, Send on WhatsApp).
- Redesigned invoice PDF and print page: header band, bill-to, items table, CGST/SGST, amount in words, Paid/Due stamp, scannable UPI QR.
- Front Desk › Catalogue (moved from Settings). Follow-ups lists every new enquiry and has Draft message, like Reviews & Referrals.
- Booking: all services and catalogue items, plus "Other service…" to type any other.
- Other business: services, customers, offers and a dashboard that fit what the owner typed (pet clinic, bakery, CA, salon, garage… 26 kinds). Every dashboard gets a "Your services" table.
- Settings › Integrations: Gmail by app password (no Composio needed; works on localhost).
- Usage: costs per agent and per call, marked exact (from OpenRouter) or estimate.
- Social Media › Approved posts › Publish now with Chief (with the picture). Chief's AI answers now use the business knowledge (services, catalogue prices, offers, contacts, skills, current numbers).
- docs/LOCAL-TESTING.md: test WhatsApp, Gmail, Composio and posting on localhost, then on the domain.

### Removed
- Dashboard setup checklist (all industries).

## [2.13.0] - 2026-11-13 — lead workflow for every industry

### Added
- The lead workflow built for real estate now runs in all nine industries, each from the owner's own flowchart and in its own words: digital marketing agency, dental clinic, skin/hair/aesthetic clinic, coach or consultant, salon/gym/studio, interior design and home services, coaching institute, and Other business (worded from the business type the owner entered: a bakery gets "order", a pet clinic "appointment").
- Per industry: its own enquiry channels, requirement questions, catalogue (packages, treatments, programs, plans, batches, services), meeting (discovery call, appointment, consultation, trial or visit, site visit, counselling or demo), who is notified, handoff, and won stage (Closed Won, Treatment Started, Member Joined, Advance Paid, Enrolled).
- Settings › Catalogue for every industry, with "Fill from my services" to start from the services entered at sign-up.
- A quick "Book …" button on Pipeline rows for a customer who just wants a slot; the lead moves to its booked stage.
- Dashboard pipeline, Guide and Chief answers ("pipeline", "hot leads", "leads due") for every industry.
- `lib/flow.js` (one engine, per-industry words), `test/v213-flows.test.mjs`.

### Changed
- Front Desk's first tab is "Pipeline" in every industry. The same phone number enquiring again updates the existing lead instead of adding a second enquiry.
- A lead can rebook its own slot without being told the slot is taken.

## [2.12.0] - 2026-11-13 — fixes from Nagendra's test round (Document45)

### Fixed
- Onboarding tour: the Back button text is visible (white on the dark card).
- Chief: Approve, Deny and Always allow now stay decided. The click was accepted by the server, but the panel then reloaded an older copy of the chat and the card went back to "Waiting for you". Cards now follow the server, and the same decision shows in the owner app's Approvals page. A social post Chief drafted on its own is put on the Social Media calendar when approved.
- Chief: notices sit at the top of the panel, clear of the chat box, close on click and after 3 seconds. "Knowledge base ready" no longer appears there.
- Settings › Integrations: Connect signs in to Composio in the same window when needed (no trip to Bot Mode), then confirms the connection with Composio directly, so the status turns to Connected. Settings and Bot Mode read the same connection list.
- Skills: each refusal says what is wrong (name unclear, instruction empty, too short, not real words). Real sentences save, count and stay after refresh.
- Booking form: separate Date and Time fields that keep their values, and a **Save booking** button that is always visible.

### Changed
- Digital marketing agency Guide: twelve steps from lead generation to renewal and the AI team, each with where to do it, what to press, an Indian example, the result, a checkpoint, and a tag: Available now / Partly available / Planned.

## [2.11.0] - 2026-11-13 — real-estate lead workflow

### Added (real estate only; the other eight industries are unchanged)
- Front Desk › **Pipeline** replaces the enquiry list: every lead with what they want, score, stage and one next-step button.
- The owner's flowchart, end to end: enquiry → existing customer? (same number updates the lead, no duplicate) → requirements (budget, location, BHK, size, timeline) → missing details asked for → inventory search → ranked matches or a "no match, adjust" message → lead score → Hot / Warm / Cold → shortlist → interested? → site visit with calendar check and alternative slots → sales-rep note → visit feedback → human handoff → sale → Closed Won → reports.
- Five agreed changes: score decides follow-up timing (Hot today, Warm 3 days, Cold monthly); 3 unanswered follow-ups move a lead to monthly nurturing, and a lead can close as Lost with a reason; day-before visit reminder and a "did not come" branch; Closed Won leads into the booking-amount invoice, review and referral; "customer said stop" ends all drafting.
- Settings › **Catalogue**: add properties one by one or paste a list; status Available / On hold / Sold. A sold property is never offered.
- Dashboard: hot, warm, cold, follow-ups due, Closed Won value, conversion, funnel, lost reasons. Guide: the ten real-estate steps. Chief answers "hot leads", "site visits", "pipeline", "leads due" from records.
- WhatsApp is used only when the buyer agreed to it; otherwise the message is drafted for a call or email. Every message waits in Approvals.
- `lib/flow-realestate.js`, `test/v211-realestate.test.mjs`.

### Fixed
- "Classs booked today" (and other plurals) now read correctly: "Classes".
- Enquiry channel list now includes Facebook and LinkedIn.

## [2.10.0] - 2026-11-12 — fixes from the team's second test round (issues2.pdf)

### Fixed
- Business name takes letters only; numbers are refused.
- Typed services, offers, customer groups and places must be real words. An entry from another industry is refused ("Facial" or "face cleaning" in a coaching institute).
- Booking and invoice forms pick the service from the business's own list. Past dates are refused, on the page and on the server.
- "Other" businesses use their own words: a bakery gets Orders, a pet clinic Appointments, others Bookings.
- AI usage showed 0: every AI call is now counted (Chief included), totals come from the month's counters, the Usage tab loads fresh numbers, and an OpenRouter key shows the spend OpenRouter itself reports.
- The same app listed twice under connectors (Slack / Slack bot).
- "Failed to fetch" is replaced by a sentence that says the server could not be reached; Privacy & data forms show their own errors; Export gives a dated file.
- Sign-in is remembered after the tab or browser is closed.
- The server prints where accounts are stored at every start, and the delivery zip no longer contains a `data/` folder, so a redeploy cannot replace live accounts with old ones.

### Added
- Location: "Other" to type a town or area that is not in the list.
- CRM (every contact with history and search), Skills (saved instructions every draft follows) and Guide (the workflow in the business's own words) in the sidebar.
- Festival and post drafts: tick Instagram, Facebook, LinkedIn, X or Select all; only ticked networks get a version.
- Chief: "connect my WhatsApp" shows the QR code at once. Plain questions about records (unpaid invoices, today's schedule, open enquiries, who needs follow-up, revenue this month) are answered from the records with no AI call.
- Exact LinkedIn picture-post and Facebook Page-post steps in Chief's rules.

### Changed
- Real accounts start empty: no sample people, bookings, invoices, drafts or posts. (`SAMPLE_DATA=on` keeps them for demos.)
- Dashboard no longer shows "Needs approval". Settings no longer has "Reminders & quiet hours" or plans and prices; "Plan & usage" is "Usage".
- "Your records" (CSV import, booking form) moved from Integrations to Privacy & data.

## [2.9.0] - 2026-11-12 — Phase 1

### Added
- **WhatsApp by QR is the main channel.** Settings › Integrations and Chief both open with "Connect with QR (free)": scan with the business phone, no API, no fees. Status, QR code, Disconnect, and the risk line are shown in both places.
- **WhatsApp inbox in Front Desk › Enquiries.** A message from an unknown number becomes one card with **Accept (add as lead)** or **Decline (never ask again)**. Known people and accepted leads get a thread; replies are drafted, approved in Approvals, then sent from the owner's own number.
- Approved WhatsApp messages go out from the QR-linked number first; the paid official API (Meta / Gupshup) is the fallback and is labelled "Bulk marketing (official API, paid)".
- Send cap for the QR channel: 20 messages an hour, 100 a day, spaced 4 s apart, one person at a time, never groups or broadcasts. STOP from a customer opts them out.
- The QR link reconnects by itself after a dropped connection (up to 10 tries with backoff); a logout from the phone clears the session.

### Changed
- `WHATSAPP_QR` is on by default on a server that stays running (`WHATSAPP_QR=off` turns it off). It never runs on serverless hosts.
- Bot Mode (workplace): the CRM and Owner Insights agents are hidden (their data stays for Chief), the Skills section and the duplicate Plugins button are gone, "Rules & skills" is now "Approval rules", and the agent form says "Agent type".
- Instagram posts stop with a clear "Not published" reason when the server cannot convert an image to JPEG, instead of sending a PNG that Instagram rejects.

### Privacy
- A declined WhatsApp number is stored only as a one-way hash; its messages are not kept. An undecided card keeps only the sender's name and the latest preview.

## [2.8.0] - 2026-11-11

Full issue-by-issue status: `docs/FIX-REPORT.md`. Workflows and user guide: `docs/WORKFLOWS.md`.

### Added
- **Digital marketing agency** industry (first tile, `/Marketing`) with its own labels, services, audiences, offers and sample rows.
- **One rules file** for onboarding fields, `lib/onboarding-rules.js`, loaded by the page and enforced again by the server.
- **Multi-location picker**: search, pick several cities, tap again to remove; only cities from the list are accepted.
- **Industry suggestions** for services, customers and offers. Offers apply as an invoice discount before GST.
- **Front Desk** with two primary buttons, modal forms and four tabs (Enquiries, Appointments, Follow-ups, Reviews & Referrals).
- **Settings tabs**: Business profile, AI & API key, Integrations (Connect / Reconnect / Disconnect), Reminders & quiet hours, Plan & usage, Privacy & data.
- Book straight from an enquiry; GSTIN on invoices; first-visit tour; "Latest" jump button in Chief.
- A startup warning when the JPEG converter cannot load (the cause of failed Instagram photo posts on a server that received a copied `node_modules`).

### Changed
- Sidebar is the same six items for every industry: Dashboard, Front Desk, Social Media, Billing & Invoicing, Approvals, Settings.
- Creating an account no longer signs in. The owner signs in with the email and password they just chose.
- A business tile click selects; OK or Enter moves on.
- The API key is tested when OK is pressed on step 6, with a clear success or failure line.

### Fixed
- AWS region field showed for every AI provider (a CSS rule overrode `hidden`).
- Back and Refresh during onboarding dropped to the sign-in page and lost answers. Steps and screens are now history entries and answers are saved on every OK.
- Bot Mode and the Chief panel blinked and could ask to sign in again (the frame was rebuilt on every re-render).
- A failed sign-in message could reappear on later screens.
- Numbers, emails and symbols were accepted as business name, city, service and audience.

## [2.7.0] - 2026-10-28

### Added
- **Chat first.** After sign-in, and for the sample business, the owner lands in a chat with Chief. Chief opens with today’s open enquiries, drafts waiting for approval, unpaid invoices and visits booked today. Questions are answered from that account’s records. A Chief button on every Advanced screen opens the same chat.
- **Advanced.** The top-right switch (the old Bot Mode control, flipped) opens the full dashboards, approvals, agents and the rest of the clinic. Chat stays the default. The choice is remembered per account.
- **Home.** One page with the recovered figure, open enquiries, the approval inbox, payments due, today’s visits and revenue. Approve and Edit sit on the cards. Details open in a side drawer.
- **One theme.** `clinic-theme.css` holds the colours, Inter, radius and shadow used by chat, Home, sign-up, the wizard, pricing and settings.

### Changed
- Drafts still need approval in chat and in Advanced.

## [2.6.0] - 2026-10-28

### Added
- **Clinic workspace at `/clinic`.** An owner signs up, adds the business, and picks an industry. Seven packs share the same screens: Dental, Skin/Hair/Aesthetic, Coach/Consultant, Real estate, Salon/Gym/Studio, Interior/Home services, and Coaching institute. Each pack has its own names, sample rows and prompts. The six agents are Front Desk, Follow-up, Reviews & Referrals, Social Media, Owner Insights, and Billing & Invoicing.
- **Dashboard.** The hero is rupees recovered this month, counted once from bookings, reactivated customers, referrals and paid invoices. A weekly WhatsApp summary is drafted into Approvals. Next month is a forecast from the last 28 days. Sample rows are marked DEMO.
- **Approvals first.** Enquiries, reminders, review requests, posts, referrals and payment reminders stay drafts until the owner approves them. Approving records the OK. With no WhatsApp provider key, nothing is sent and the link stays a click-to-chat `wa.me` link.
- **Billing for the owner’s customers.** Manual invoices, optional GST left blank when there is no GSTIN, print and PDF, paid or unpaid. A Razorpay test key adds a payment link; otherwise the invoice uses a UPI link. A signed webhook marks the invoice paid. The sample business can simulate that. AaaS does not take the payment.
- **WhatsApp.** Meta Cloud API and Gupshup can send one approved template when those env keys are set and the person has opted in. Opt-out blocks a later send. Without those keys, drafts stay click-to-chat.
- **Connections.** CSV import, the public booking form, and Eka.care when server credentials are set. The sample business shows Connected (demo) and does not call Eka. Other software can POST a webhook when `CLINIC_CONNECTOR_WEBHOOK_SECRET` is set.
- **15-minute setup.** Industry, business details, import (CSV, paste or Eka), WhatsApp number, a tone sample, and an AI key. It ends with the first three drafts in Approvals. Book a setup call saves the request and does not email anyone.
- **Your own AI key, required.** Settings and the setup wizard save an OpenRouter, OpenAI, xAI, Gemini or Anthropic key. It is checked once, stored encrypted, and only the last 4 characters are shown. Clinic agent calls use that key only. Without a saved key they are refused. `CLINIC_DEMO_PLATFORM_KEY=1` (staging sample only) allows the server key, labelled “Demo key, demo only”, and the setup step shows “Continue with demo key (demo only)”. That button is absent when the flag is unset.
- **Two plans, both bring-your-own-key.** Prices live in `lib/pricing.js`. Self-hosted is ₹2,999 a month for updates and support, plus a one-time setup and install of ₹9,999, waived on an annual plan. Hosted is ₹4,999 a month: we run it, with backups, uptime and updates, and no install. Both plans include the same agents. AI usage is paid by the client to their provider. The app does not charge a card.
- **Bot Mode.** A switch at the top right of every clinic screen. On (`/clinic#bot`) opens the existing workplace chat for this account’s agents, and conversations continue there. Off returns to the dashboards. The choice is remembered per account. Drafts still need approval.
- **Landing v2.** When `AIDENTIFY_SITE=landing`, `/` serves the small-business page. `/v2` still serves it. v1 stays at `/v1`. `/white-label` is the agency page.

### Changed
- The cost meter is informational: “Usage on your <provider> key, paid to your provider”.
- An old expiry stamp does not lock the clinic workspace.
- The product name is AaaS (Agents as a Service) on titles, the app, emails, public pages and docs. Vercel projects, domains, env vars, the npm package name and database names are unchanged.

## [2.5.0] - 2026-10-20

### Added
- **Telegram.** Each account pastes a BotFather token on the Inbox page. The webhook URL has a hook id and no token in it. `X-Telegram-Bot-Api-Secret-Token` must match the secret stored for that account. The owner’s private messages go to the Chief of Staff. Customers reach the front desk only if the owner turns that on. Those replies start as needs approval. The front desk still cannot be set to full auto. There is no per-message fee.
- **Slack, per account.** A bot token and a signing secret, separate from the server-wide Socket Mode bot. The raw body is checked with `X-Slack-Signature` and the timestamp before the event is trusted, including the URL-verification challenge. DMs and mentions from the owner go to the Chief. Customers reach the front desk only when that is turned on.
- **WhatsApp QR (beta, owner only).** Off unless `WHATSAPP_QR=on`. The linked number is the only number that can talk to the Chief, in the chat with itself. Other people, groups and broadcasts are ignored. It cannot message customers or send a broadcast. The Inbox page shows that this is unofficial and that WhatsApp can restrict the number. On Vercel and other serverless hosts it does not open a socket, and the rest of the app keeps working. It needs a server that stays running.
- **Encrypted per account.** Tokens and the WhatsApp QR session sit in the same sealed channel credentials as the Cloud API token. Logs and `GET /api/channels` show a hint, not the secret. Webhook ids are not written into the request log.

### Notes
- A Chief reply in the owner’s own Telegram, Slack or WhatsApp QR chat is delivered, because that is the conversation. A message to a customer still waits in Approvals.
- A Telegram or Slack token that starts with `mock_` is rejected unless `CHANNELS_MOCK=on`. With that switch and `AI_MOCK`, tests run without Telegram, Slack or WhatsApp. The signature check still runs.
- This build does not deploy the change. Setup steps are in `docs/CHANNELS.md`.

## [2.4.1] - 2026-10-20

### Changed
- **Audience widened to Indian small business owners** (approved by Phanindra, 20 Oct 2026). Landing page hero is now "Never miss a lead again. Your AI front desk on WhatsApp." with a new subhead, title and meta description. "Who it's for" has six cards: clinics (enquiries and appointments only), coaches and consultants, real estate brokers, interior designers and home services, institutes/salons/gyms/studios, and agencies as white-label resellers. FAQ and early-user copy updated; pricing FAQ says there are no online payments yet.
- **Business type picker.** The waitlist form and the in-app onboarding both offer the same 15 business types, with no default selected. A choice is required. The onboarding picker used to preselect "Clinic / dentist".
- Chief of Staff's business profile line now shows the readable business type.

## [2.4.0] - 2026-10-20

### Added
- **Agency workspaces.** A customer can turn their login into an agency and add client workspaces and staff. Each client is still their own account, so one client cannot read another, and one agency cannot read another agency’s clients. Staff roles are owner, admin, and member.
- **Branding.** Name, logo, colours, support email, and a hostname. The login page on that hostname, the app after sign-in (name, logo, and the colour on the top bar and primary buttons), sign-in and password-reset wording, and the website chat use it. DNS setup is documented. Saving a hostname does not change DNS or issue a certificate.
- **Playbooks into a client.** Install writes only after confirm. Workflows stay drafts. Nothing is enabled or sent.
- **Per-client usage and caps.** AI calls, AI cost, messages, and leads for the month. A full cap blocks the new call, message, or lead.
- **Manual usage summary.** CSV and a printable HTML page, with the agency’s markup. AI stays in USD and messages and leads stay in INR. No payment is taken.
- **View as a client.** Owner or admin only. An audit line is written first. The session is read-only and lasts about two hours.

### Notes
- This is still the current per-account store. It is not organisations, memberships, or row-level security, and it is not a LangGraph runtime.
- Billing and Razorpay stay shelved. The summary is for an invoice you raise yourself. It is not a tax invoice.
- Mail to a client’s contacts sends only from the Gmail that client connected. The platform mailbox is not used for that. Creating a client does not send email. Sign-in codes and password resets still use the server mailbox, with the agency’s name on them.
- A cap is checked when the action runs. It is not a lock across every process. The website chat rate limit is still per process. The hosted routine tick is still often once a day.
- View-as cannot send, change, or open the agency. A member cannot view-as. The Back to agency bar stays on screen, and the business-setup form does not open.

## [2.3.0] - 2026-10-20

### Added
- **One inbox per account.** WhatsApp, SMS and email sit on the Inbox page, matched to a CRM contact and written onto that contact’s timeline. Credentials are stored encrypted, the same way a bring-your-own AI key is stored. The page and `GET /api/channels` show a hint, not the secret.
- **WhatsApp Cloud API.** Each account pastes its own phone number id, access token and app secret. The webhook URL has no account id in it. The account is chosen from the phone number id, then the signature is checked with that account’s app secret. A verify token is shown once. Outside 24 hours of the last inbound message, a free-form reply is refused and a template name is required. The whole message `STOP` (and the usual opt-out words) sets consent to Opted out and nothing is sent back.
- **SMS adapter.** Twilio, MSG91, or `mock`. Inbound SMS is routed by the destination number you saved, then checked with that account’s secret. MSG91 can carry a sender id and a DLT template id you already have. This build does not register DLT for you.
- **Inbound email.** Sync uses the Gmail connection already on the account. With the test switches on, a mock inbound email can be posted for the signed-in account only.
- **Workflow sends.** A sentence can add a WhatsApp step or an SMS step. Both start as needs approval, use the same approval queue, and keep the contact-only rule, the step cap and the account ceiling. Opt-out skips them. A WhatsApp outside the 24 hour window waits unless the step names a template.
- **Front desk.** Answers inbound WhatsApp and the website chat from this account’s business profile and FAQs, asks what the lead wants, and can offer call times (Monday–Friday 10:00–18:00 Asia/Kolkata by default). A reply is a draft unless you turn on auto within limits. Full auto is not available. If the desk is unsure, or the message tries to change the rules, it hands the chat to you and does not send.
- **Website chat.** Each account can create an embeddable widget. The token is unguessable, the script is rate limited, and drafts are not shown to the visitor. Setup is in `docs/CHANNELS.md`.

### Notes
- This is still the current per-account store. It is not a separate database, and it is not a LangGraph runtime.
- Mock providers (`mock_` WhatsApp tokens, SMS provider `mock`, and `CHANNELS_MOCK` together with `AI_MOCK`) let the tests run without Meta, Twilio, MSG91 or Google credentials. The signature check still runs.
- A webhook cannot name an account. Two phone number ids in one payload are rejected. Deleting an account removes the number indexes and the widget token.
- The 24 hour window is the last inbound message stored here, not a call to Meta’s window API.
- The front desk decision is rules. The model may only make it more cautious. Inbound text never changes autonomy.
- A booking is saved when the confirmation is actually sent. Google Calendar is optional. A mock calendar link is available only with the test switches on.
- The widget rate limit is per process. The hosted routine tick is often once a day, so a workflow send waits for that tick.
- Voice is not included. Embedded Signup is not included.

### Review fixes (PR #3)
- Approved emails from customers send only from their own connected mail; the server's mailbox is used only for the server owner (`allowPlatform`).
- Playbook import: 256 KB cap; scripts, iframes, event handlers and `javascript:` links stripped; specific addresses dropped from `allowed_recipients`; outbound steps still locked to needs approval.
- Playbook export: emails and phone numbers in prompts/templates replaced with "[contact removed]".
- Tests: test/review-pr3.test.mjs; e2e scenario j (weekly review on the test clock, apply, export/import preview/install, cross-account 404).

## [2.2.0] - 2026-10-20

### Added
- **Weekly suggestions.** On the same routine tick as workflows, each account is reviewed about once a week. The review reads only that account’s timeline, email opens and clicks, workflow runs and approvals, and writes 3 to 5 plain sentences. For example: “Emails sent on Tuesday get about 2× the opens of other days” or “Leads from LinkedIn convert best.” Open them on the Suggestions page.
- **Apply does not send.** Apply on a suggestion saves a draft workflow, or a change that still needs a separate Confirm. A draft stays off until you turn it on. Confirm copies words or remembers a preference. It does not send, post or pay, and it does not change a step’s approval setting or its send caps.
- **What the account learns.** Shortening a subject twice, repeating a greeting, or rejecting a draft with a note is remembered for that account and used the next time a sentence becomes an email. You can still set a step to auto afterwards.
- **A/B tests on an email step.** Two subjects and bodies are split across contacts. Opens and clicks are counted. Auto-pick copies the winning words only when you already set that step to auto or auto within limits. It never sends, and it leaves the approval setting, the step cap and the account ceiling alone. Otherwise the winner waits for Apply, then Confirm.
- **Playbooks.** A playbook is workflows, agent notes, pipeline stages, custom fields and email templates. Export writes JSON for this account with no contacts and no secrets. Preview lists what will be created. Install writes only after you confirm. Built-in starters cover an agency, a digital marketing business and an email marketing business. There is no real-estate starter.
- **Installed workflows stay drafts.** Send, post and pay go back to needs approval. Installing does not turn a workflow on and does not send anything.

### Notes
- This is still the current per-account store. It is not a separate database, and it is not a LangGraph runtime.
- The weekly review runs on the existing routine tick. On the hosted app that tick is often once a day, so a review that is due is picked up on the next tick.
- “Tuesday” means that weekday in UTC, on the tick that ran the workflow.
- An A/B email gets a tracking image and rewritten links so opens and clicks can be counted. The email still waits for approval, or for the send caps, before anything goes out.
- Auto-send still has the limits from v2.1: only the contact’s own address, the step’s daily cap, and an account ceiling (`WORKFLOW_SEND_DAILY_MAX`, default 50, and 0 means none). Workflow mail never uses the platform mailbox.
- Suggestions are for this account only. A playbook you export is visible only to this account. The starters are built in. This is not a public marketplace.
- Nothing in Apply, Confirm, auto-pick or Install sends an email.

## [2.1.0] - 2026-10-20

### Added
- **Workflows in plain English.** On the Workflows page, describe what should happen in a sentence. For example: “When a new lead comes from LinkedIn, tag them, draft a welcome email, and remind me in 2 days if no reply.” The same AI you already use (OpenRouter, or the free test AI) turns that into a trigger and steps. You read it back in ordinary words, then turn it on, pause it, or delete it. Run history sits on the same page.
- **What can start a workflow.** A new lead, a stage change, a tag being added, an email open, a link click, a form submission, or a schedule such as every morning.
- **What a step can do.** Tag a contact, change their stage, add a note or a task, draft an email, send an email, prepare a post, record a payment step, wait, or remind you in the app.
- **Each step has a setting.** Needs approval, auto within limits (a daily cap and an allowed-recipient list), or auto. Anything that sends, posts or pays starts on “needs approval” and lands in the Approvals queue you already have. You can change an email step after you have read it. Posts in this version still wait as drafts. A payment step never charges anyone.

### Notes
- This is still the current per-account store. It is not a separate workflow database, and it does not use a new agent runtime.
- Runs happen on the existing routine tick (every minute on a self-hosted box, or when the daily hosted job runs). A wait of two days finishes on the first tick after those two days.
- “They replied” means the contact’s history has a line that says they replied. A real inbox reply is not read yet.
- “Every morning” means once a day on that tick, not a guaranteed clock time.
- Approving a draft still does not send or post it. An email is sent only when that step is set to auto (or auto within limits), the recipient is allowed, the daily cap is not used up, and email is connected. If it cannot send, it waits in Approvals and nothing goes out.
- Turning a sentence into a workflow needs an AI key, or the free test AI. The test AI gives the same workflow every time for the same sentence.

## [2.0.0] - 2026-10-20

### Added
- **One timeline per contact.** Open Contacts, pick a lead, and you see one list in time order: history, notes, stage changes, tasks, emails and drafts that are waiting for approval, agent runs that named that contact, form submissions, and page visits. Add a note or a task from the same page. Nothing on this page sends, posts, or pays.
- **A small dashboard.** The Contacts page shows how many leads you have, where they came from, how they sit in the pipeline, and how many have reached Won. It also counts email opens, link clicks, and page views for your account only.
- **Email open and click tracking.** You can put a tracking image and rewritten links on an email that is still waiting for approval. Approving that email is still a separate step. Opens and clicks show up on that contact’s timeline. A contact marked Opted out is not tracked, and new tracking links are refused for them.
- **Where a lead came from.** A public form records the campaign tags on the link (source, medium, campaign, and the usual ad click ids) and adds a visit plus the form submission to that contact’s timeline. A page-visit link does the same for a page you share yourself.

### Notes
- This is still the existing per-account store, not separate database tables, organisations, or row-level security. Those stay on the later v2 plan.
- Tracking is not added to an email by itself. You add it to a draft, then you approve the draft before anything is sent.
- An open, a click, or a visit does not start an agent. Older chats are not copied onto the timeline; only a new chat that includes the contact’s email is recorded, and the prompt text is not stored.
- The open image is a rough signal (many mail apps block images). Plain-text emails get rewritten links only.
- There is no site snippet, consent banner, or download/delete-my-data flow in this release.

## [1.15.0] - 2026-10-20

### Added
- **CRM settings screen.** Account menu → "Leads: fields, stages, CSV". Set your pipeline stages and your own lead fields there, without the API. The CRM refreshes by itself after an import or a settings change.
- **Backups and a restore drill.** `scripts/db-backup.mjs` backs up the database to a checked, optionally encrypted file. It restores into a new schema (never over live data by accident) and runs a full restore drill. The first drill on staging passed: 13 rows restored in 7 seconds, and the copies matched exactly. See docs/BACKUPS.md.
- **Monitoring endpoint.** `/api/health/deep` shows whether the database answers (it returns 503 when it doesn't), the version, whether AI is ready, and when the daily routine run last happened. It holds no customer data. docs/MONITORING.md has the uptime and error alerting plan.
- **One-command rollback.** `scripts/vercel-rollback.sh <project>` switches back to the previous deployment instantly, and `undo` switches forward again. The live demo asks for a typed "yes" first.
- **Cost notes** (docs/MONITORING.md) and an **AWS deployment plan** in Mumbai, inside a private network (docs/DEPLOY-AWS.md). These are documents only; nothing was created on AWS.
- Staging tests now also cover app connections, approvals (edit, reject with a note, batch, history, clear) and the CRM (fields, stages, CSV import and export, tags), each checked against a second account.

## [1.14.0] - 2026-10-20

### Added
- **Connection status for your apps.** Each connected app now shows Connected or Reconnect needed. A new "check" tests Gmail and Slack right away (Gmail app passwords over SMTP, Google sign-in, and Slack). When an app stops working, for example an expired sign-in, it's flagged with a plain reason. To reconnect, connect it again; disconnecting tells you whether anything was actually removed.
- **Smoother approvals.** A new Approvals screen (account menu):
  - Edit an email (to, subject, body), a post or a draft before approving it.
  - Reject with an optional reason.
  - Tick several items to approve or reject them together (up to 25, with a confirm step).
  - See the full history: what was approved, rejected or edited, and the result.
  - Clear decided items; anything still waiting is kept.
  - Nothing is sent, posted or paid until you approve that exact item.
- **A more flexible CRM.**
  - Your own custom fields: text, number, date, a pick-list, or a checkbox.
  - Your own pipeline stages. Removing a stage moves its leads to another stage and records it.
  - Add or remove tags on many leads at once, and filter by tag or stage.
  - CSV import with a check step first. It shows new, updated, skipped and problem rows before anything is saved, and duplicates are skipped unless you choose Update.
  - CSV export, made safe to open in spreadsheets.
  - Every change goes into the lead's history, ready for the contact timeline in v2.

## [1.13.0] - 2026-10-20

### Security
- **Customers are kept strictly apart.** We checked every API route and added tests that sign in as one customer and try to read, change or delete another customer's leads, routines, approvals, memories, chats, activity and settings. All of it is refused.
- **Shared admin settings are staff-only.** A customer could set the plans and payment-gateway name before an admin had saved them. Now a customer can only add their own payments.
- **The owner's signed-in browser is only for the owner.** Before, another account's research or browser agent could use the owner's signed-in browser profile. Other accounts now always get a fresh, empty browser.
- **The remote browser is off by default.** It needs `REMOTE_BROWSER=on` on a self-hosted server and is always off on the hosted version. It stays owner/admin only, with time limits and an audit log.
- **Deleting an account also deletes its agent activity history.**

### Changed
- Billing (Razorpay and GST invoices) is shelved until there is a GSTIN. Early customers are invoiced manually.

## [1.12.0] - 2026-10-20

### Added
- **Agent activity.** A new "Agent activity" item in the account menu shows every agent (Chief of Staff first): whether it's ready, waiting for your approval, or its last run failed; when it last ran and how long it took; the steps it took; its routines and next run time; and its recent errors in plain words.
- **See the agent working.** While the Chief of Staff or an agent is answering, the chat now shows each step as it happens (for example "Searched saved data", "Read Gmail", "Draft waiting for your approval") instead of only three dots.

### Notes
- True word-by-word streaming of answers is not in this release: agents use tools in several rounds, and the live steps give most of the "it's moving" feel at a much lower cost. Approval-first is unchanged; nothing sends, posts or pays on its own.

## [1.11.0] - 2026-10-19

### Changed
- **One sign-in screen.** Sign in, Create account and Forgot password are now three tabs on the same screen. Old links like `/login`, `/signin`, `/signup`, `/register`, `/forgot-password` and `/reset-password` all lead there. Admins still sign in from the same screen with the User / Admin switch, and `/setup` still creates the first admin. Google sign-in stays hidden until it's set up.
- **Clear password rules.** When you create an account or set a new password, the rules show under the box and tick off as you type: at least 8 characters (12 for staff), and not a common or easy-to-guess password. The server checks the same rules.
- **Friendlier lockouts.** The limits are unchanged: 10 wrong passwords per email and 50 per network in 15 minutes, and only wrong passwords count. When you have 3 tries or fewer left, the message tells you how many. When sign-in is paused, it tells you how many minutes to wait and points you to "Forgot password?".

### Added
- **Show/hide password** on every password box: sign-in, new password, change password, delete account, and the API key boxes.
- **Password reset.** "Forgot password?" emails you a link that works once and expires after 30 minutes. Only a scrambled (hashed) copy of the link's code is stored, and asking again cancels the old link. After a reset, the old password stops working and every other session is signed out. The screen never says whether an email has an account. Requests are rate-limited to 3 per email and 20 per network every 15 minutes. If the server has no email sender, the screen says so plainly instead of pretending an email went out. New endpoints: `POST /api/auth/forgot` and `POST /api/auth/reset-password`.
- Tests: unit tests for password rules, the reset link's life cycle and the lockout messages. There's also a new end-to-end scenario **f**: a weak password is refused, a strong one works, then reset, the old password is refused and the new one works. On mock-AI servers only, the reset reply includes the code for throwaway `e2e-*@example.com` accounts so the test can finish the flow. It never does this on the live demo.

## [1.10.0] - 2026-10-19

### Added
- **Leads API.** Scripts, website forms and automation tools can now add one lead at a time to your CRM with `POST /api/leads`. They can also list, read, change and delete leads (`GET`, `PATCH`, `DELETE /api/leads/:id`). The leads show up in the app's CRM straight away. See `docs/API-LEADS.md`.
  - The same email or phone isn't added twice. You get the existing lead back, and can update it with `"upsert": true`.
  - Add `followUp` (for example "in 3 days") and the CRM agent drafts the follow-up for your approval at that time. Nothing is ever sent automatically.
  - Each account only ever sees and changes its own leads. Saves at the same moment don't overwrite each other: 8 leads added at the same instant on staging all arrived.
- The end-to-end suite has a fifth journey covering the leads API.
- **Team handover plan** in `docs/TEAM-HANDOVER.md`: what is built, known issues, the roadmap from v1.10 to v2.8, and the stress-test steps to repeat for every release.

## [1.9.0] - 2026-10-19

Faster, safer and more useful for new accounts. These fix the top problems the v1.8.0 tests found.

### Changed
- **Much faster hosted app.** The app's servers moved next to the database, in Singapore (close to India). Each page now asks the database fewer questions.
  - Measured on staging, server time, before → after:
    - Plain AI request with test AI: 1.1 s → 0.014 s.
    - Account delete: 4.2 s → 0.07 s.
    - Loading a workspace: 0.9 s → 0.01 s.
  - Agent chat with real AI went from about 20 s to about 6 s typical.
- **Your data stays yours, and loading it no longer reads everyone's.** Loading a workspace now reads only your own records instead of scanning the whole database.
- **No more hanging on slow AI.** When the AI is slow, you get a clear "took too long, try again" message within 50 seconds, instead of the request being cut off. Public lead and quote pages never make a visitor wait more than about 8 seconds. If the AI is slow there, they use the built-in reply.

### Added
- **Business profile at signup.** New accounts can describe their business in one line, and add more later through `/api/profile`. Every AI draft, agent chat and scheduled routine starts from it, so posts mention the right business without being told each time.
- **Approvals work from day one.** Without connecting any app, the agent puts posts, replies and emails in your approval queue as drafts. Approving a draft sends nothing: you copy it and post it yourself. Apps connected with only a key, such as Trello, now give a clear "approved draft" instead of an approval that always failed.
- **One-off follow-ups through the API.** `POST /api/routines` accepts `run_at`, for example "follow up in 3 days", and an optional repeat.
- **Daily scheduler.** The hosted app runs due routines every morning at 08:00 IST. Instructions for a free every-minute pinger are in `docs/STAGING.md`.
- `test/e2e/bench.mjs` measures speed on any copy of the app.

### Fixed
- Deleting an account now removes its rows completely instead of leaving empty ones behind. It also removes its email from the AI spend log; the totals stay.

## [1.8.0] - 2026-10-19

Real-customer journeys tested from start to finish (stress-test plan, phase 1).

### Added
- **End-to-end test suite** (`npm run e2e -- --base <url>`). It runs four real journeys against a live copy of the app. Each creates throwaway accounts and deletes them afterwards.
  - **Agency owner:** saves a business profile, drafts 10 posts and replies, and approves or rejects the agent's proposals.
  - **Lead flow:** a visitor fills in the quote form, the lead appears in the CRM, a follow-up is scheduled and actually runs.
  - **Own AI key:** wrong keys, out-of-credit keys and revoked keys all give clear errors and never fall back to our shared key.
  - **Outside script:** logs in, sends tasks, and is refused with fake, changed or logged-out tokens.
- **Test report** (`test/e2e/REPORT.md`) with pass/fail, timings, AI cost and every problem found, ranked by severity.

### Fixed
- Sending broken data to the hosted API now gets a clear "not valid JSON" answer instead of a server error.
- Deleting an account now also switches off its public links (lead forms, quote and rating pages). Before, those links kept pointing at the deleted account and its email.

### Results
- On the staging copy all four journeys pass, with free test AI and with real AI. The real-AI run cost about a quarter of a cent.
- Nothing was sent or posted without approval, including when a message tried to trick the agent into emailing and posting.
- Bigger issues found are listed in the report for the next phase. The main ones:
  - Loading a workspace reads the whole database.
  - Every request has noticeable fixed delay.
  - Slow AI answers come close to the hosting time limit.
  - New accounts can't get approvals until they connect an app.
  - Scheduled work only runs when something triggers it.

## [1.7.1] - 2026-10-19

A safe place to test (stress-test plan, phase 0). Nothing changes for demo users.

### Added
- **Staging copy** at https://aidentify-staging.vercel.app. It has its own database area, its own $2 AI budget and its own passwords, so test runs never touch the live demo or its $10 AI budget. See `docs/STAGING.md`.
- **Free test AI ("mock AI").** It gives fixed, made-up answers with made-up costs, so tests cost nothing. It only switches on when two separate settings are both set, and it never quietly falls back to paid AI.
- **Request log.** Every API call now writes one short line with which page was called, whether it worked, how long it took, how many AI calls it made and what they cost. Accounts appear only as a scrambled id, never an email.
- **Admin metrics page** (`/api/admin/metrics`). Admins see speed, errors and AI spend per API route, plus the shared AI budget.
- Tests for the mock AI and the request log.

## [1.7.0] - 2026-10-18

Hosted demo and public waitlist (launch-readiness step 2).

### Added
- **Public demo on Vercel.** Sign up with email and password at https://aidentify-demo.vercel.app. The demo uses Neon Postgres (schema `demo`) and keeps Slack and the board worker on a separate always-on box.
- **Marketing waitlist site.** https://aidentify.vercel.app explains Agents as a Service, who it is for, benefits and features, and lets people join the waitlist. The same form also lives at `/waitlist` and `/early-access` on the demo.
- **Waitlist form fields.** Name, email, business type, city and WhatsApp. Email is required and checked. One row per person: the same email or WhatsApp updates the existing row instead of adding a duplicate. Admins can export CSV from `/api/waitlist?format=csv`.
- **Shared AI with a soft $10 cap.** New demo users can chat right away on a shared OpenRouter key. Soft limits stop the shared pool (total, daily, and per-customer). Staff still count toward the pool.
- **Bring your own AI key (BYOK).** During onboarding or later in the user menu / Settings, paste an OpenRouter, OpenAI, xAI, Google Gemini or Anthropic key. It is checked once, stored encrypted, and never shown again. BYOK users are not limited by the shared pool.
- **Hosted AI docs and tests.** `docs/HOSTED-AI.md` plus automated tests for the key store and waitlist rules.

### Changed
- **Google and email-code sign-in stay hidden** on the hosted demo until OAuth / SMTP are configured. Email + password sign-up stays open.

## [1.6.0] - 2026-10-18

### Changed (please read)
- **AaaS is now proprietary: all rights reserved.** From this version on, nobody may use, copy, change or share the code without written permission from Phanindra Malladi / AaaS. See LICENSE.
- **Earlier versions are not taken back.** Versions up to v1.5.0 were published under the MIT License. If you got one of those versions under MIT, you keep the MIT rights for that version. The new terms apply to v1.6.0 and later.
- **Contributions by invitation only.** Invited contributors sign a written agreement (a contributor licence agreement or a copyright assignment) before their work is merged.
- The README, contribution guide, app settings (About) and app details now say "all rights reserved" instead of MIT.

## [1.5.0] - 2026-10-18

Storage you can host, and an automated test suite. A self-hosted server with no database keeps working exactly as before.

### Changed (please read)
- **Hosted deploys must use Postgres.** With `HOSTED=1`, `NODE_ENV=production` or on Vercel, the server now refuses to start without `DATABASE_URL` and says why. Your own computer or a single server without `DATABASE_URL` still uses `data/kv.json` and prints a note.

### Added
- **Any Postgres, not only Neon.** Neon addresses use Neon's HTTPS driver; other addresses use a connection pool. Brief network errors are retried.
- **No lost updates.** Account changes merge with the latest saved copy, and workspace saves take a short database lock, so two servers writing at the same moment do not overwrite each other. Before this, two sign-ups at the same moment could lose one account.
- **Automatic database setup and upgrades.** Tables, an index for faster lookups and a record of applied upgrades are created on start. `DATABASE_SCHEMA` keeps them in their own schema.
- **Move data between the file and Postgres.** `npm run db:migrate-from-file` (with `--dry-run`; safe to repeat; checks the count and a hash) and `npm run db:export-to-file`.
- **Automated tests,** run on every push: sign-up and login; approval-first for social posts and email (nothing goes out while pending, reject stops it, approve sends it); the browser's pay/buy/submit steps wait for approval; Chief of Staff hands work to the right agent and a group lead turns a goal into board tasks for the right members; saved connector keys are encrypted and never shown back; both storage types. Outside services (AI, Buffer, email) are stand-ins, so tests cost nothing and send nothing.
- **Billing groundwork.** A checker for Razorpay-style signed webhooks, ready for the payments step. Payments themselves are not built yet; that test is marked as skipped.

## [1.4.0] - 2026-10-18

Security basics before launch. Existing servers keep working with no changes: if you already set `ADMIN_PASSWORD`, nothing changes for you.

### Changed (please read)
- **No more default passwords.**
  - The old built-in logins (`admin1234` and `team1234`) no longer exist.
  - On a new server, the first visit opens a short setup screen where you create your own admin password. You need a one-time code shown in the server log, so a stranger who finds the server first cannot take it over.
  - Instead of the setup screen, you can put a strong `ADMIN_PASSWORD` in `.env` before the first start.
  - Weak or common passwords are refused. Staff passwords need at least 12 characters.
  - **If your server still uses an old default password,** that login is now refused. Put a strong `ADMIN_PASSWORD` (or `TEAM_PASSWORD`) in `.env` and restart: the account takes the new password automatically.
- **The demo account needs its own password.** With `DEMO_MODE=1` you must also set `DEMO_USER_PASSWORD`; there is no default demo password any more.
- **New default staff emails.** If you never set `ADMIN_EMAIL` / `TEAM_EMAIL`, new servers now use `admin@aidentify.local` and `team@aidentify.local`. Existing accounts are not touched.
- **The Android app has a new ID (`com.aidentify.app`).** Android treats it as a different app: people with the old app must install the new one and sign in again, and the old one can be removed. The desktop app ID is now `com.aidentify.desktop`. No new app builds come with this release, because the Android and Windows build tools are not set up on the build machine.
- **Installing needs repository access.** The code repository is now private, so the old `curl … | bash` one-liner no longer works. Clone it with the GitHub CLI or SSH, then run `./install.sh`; `npm run update` keeps working from that clone.

### Added
- **Safer remote browser.** The private link to the agents' signed-in browser:
  - closes after 60 minutes at most, even while in use (`REMOTE_BROWSER_MAX_MIN`);
  - can be opened at most 6 times an hour (`REMOTE_BROWSER_OPENS_PER_HOUR`);
  - records every open and close in an audit log.
  - Only you (the Slack owner, a signed-in admin, or your own Chief) can open it. Another account's agents cannot.
- **Security guide.** SECURITY.md explains the remote-browser risks: anyone with the link controls your signed-in accounts; what the ngrok warning page is; how to cut access off. It also has a hardening checklist for going live.
- **Automatic tests** (`npm test`, run on every change) check that:
  - first-run setup is required;
  - default passwords never work;
  - weak passwords are refused;
  - the remote browser cannot be opened without signing in.
- **HANDOFF.md**: one page on what has shipped, what is in progress and what is known to be missing.
- **`npm run social:snapshot`**: a read-only snapshot of X, LinkedIn and Facebook analytics, taken in the agents' browser.

### Fixed
- Leftover "AgentSphere" names were replaced with AaaS. Internal names that existing data depends on (a database table name and two hash prefixes) were kept on purpose so nothing breaks.

## [1.3.0] - 2026-10-17: read-only X, LinkedIn and Facebook analytics snapshot in the agents' browser profile. It writes a dated report, a TSV row and screenshots, and reports signed-out or wrong-account sites instead of guessing.

## [1.3.0] - 2026-10-17

### Added
- `/settings` control panel with 16 sections, search and a mobile layout. It is admin-only (or the `SETTINGS_OWNERS` / `SLACK_ACCOUNT_EMAIL` account). Saved values win over `.env`, which wins over defaults, and most changes apply without a restart. Secrets are encrypted at rest (AES-256-GCM) and shown only as their last 4 characters. Changes go to an audit log. See `docs/settings.md`.
- Providers: OpenAI, Google Gemini and Ollama/OpenAI-compatible servers, alongside OpenRouter, Anthropic and xAI.
- Cheap/strong model tiers (`AI_MODEL_CHEAP`, `AI_MODEL_STRONG`) and per-agent tiers. Goal planning uses the strong model.
- Fallback models (`AI_FALLBACKS`), plus temperature, max tokens and timeout settings.
- Usage tracking per day, agent and model. Cost is estimated: OpenRouter's reported charge, or OpenRouter's public prices.
- Monthly spending cap (`block` or `warn`), with alerts at 50/80/100% by Slack DM.
- Test buttons for every provider key, Slack, GitHub, Gumroad, Buffer, Composio, Tavily, Gmail and the browser tools, plus a test prompt.
- OpenRouter model browser with prices.
- Approval switches (`ask`/`block`) for email, social, app actions, risky browser steps, lead replies, GitHub and Gumroad.
- Notification switches, agent memory switch, house rules for agents, `AGENT_MAX_STEPS` and `APP_TIMEZONE`.
- Branding (name, colour, logo).
- Backup download and restore with a dry-run diff and a safety copy.
- Update check against GitHub releases, a staff password change and "sign everyone out".
- Server log view with secrets masked.
- Slack reconnects by itself when its tokens change in Settings.

### Changed
- All model calls go through one routing path (`lib/llm.js`). The old single-call helpers in `lib/backend.js` were removed.

### Earlier unreleased
- README "Use cases" section: six setups for agencies and digital/email marketing teams, each with the features it uses and a "Try it" step.

## [1.2.0] - 2026-10-17

First public open-source release.

### Added
- One-line installer and updater (`install.sh`, `npm run update`) that installs the latest tagged release and keeps `.env` and `data/`.
- Dockerfile and `docker-compose.yml` with a persistent `data/` volume.
- Remote browser: owner-only Slack DM commands `open browser`, `browser status` and `close browser`, plus a Chief `remote_browser` tool. Runs a private Xvfb display with Chrome on the agents' profile, x11vnc and noVNC behind a random token, through an ngrok or cloudflared tunnel, and closes itself after an idle timeout.
- Chief operations tools: list, pause, resume and create schedules; list and cancel board tasks (`/api/board/cancel`). Agents are told never to claim an action they did not complete.
- `SLACK_NOTIFY_CHANNEL` for review cards, failures and briefs.
- Free lead finder: board routines, Slack briefs, per-draft approvals and approved replies sent through the browser.
- Persistent browser profile with an owner sign-in window (`npm run browser:login`) that uses plain Google Chrome; read-only `gumroad_stats`.
- Factory tools: sandboxed project folder and approval-gated GitHub and Gumroad publishing.
- Slack bot in Socket Mode: owner-only DMs routed to the orchestrator agent, per-conversation history, group goals (`desk: ...`), review notifications with Approve and Reject buttons.
- Groups, task boards, a worker loop and paused routines.
- Open-source project files: MIT LICENSE, CONTRIBUTING, SECURITY, CODE_OF_CONDUCT, issue and PR templates, CI syntax check (`npm run check`).

### Changed
- Rebranded to AaaS across the UI, emails, Slack messages, prompts, docs and app names.
- Slack: DMs are answered asynchronously with an instant :eyes: reaction, missed DMs are answered after a reconnect, and a watchdog forces a reconnect about 60 seconds after a pause or dead socket.
- Goal planning always chains two or more tasks; research tasks get 25 steps; longer model timeout.
- README rewritten for installers and contributors; the previous long README is now `docs/guide.md`.

### Fixed
- Literal `\n` in Slack replies; clearer replies for stale approvals.
- Clean shutdown on SIGTERM.

## [1.1.0] - 2026-10-17

### Added
- Initial AaaS build: web workspace with sign-in (email + password, email code, Google), agents with knowledge bases, Chief of Staff orchestrator, routines, connectors (OAuth, API keys or Composio), Gmail, Buffer social posting, web search, real browser agents, customer share links and live apps, local file or Neon Postgres storage, and Vercel deployment.

[Unreleased]: https://github.com/aidendify/AaaS/compare/v1.4.0...HEAD
[1.4.0]: https://github.com/aidendify/AaaS/releases/tag/v1.4.0
[1.3.0]: https://github.com/aidendify/AaaS/releases/tag/v1.3.0
[1.2.0]: https://github.com/aidendify/AaaS/releases/tag/v1.2.0
[1.1.0]: https://github.com/aidendify/AaaS/commit/b63634d
