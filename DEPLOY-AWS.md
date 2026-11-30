# Moving AIdentify off Vercel (AWS, Lightsail or any VPS)

AIdentify is a plain Node server (`node server.js`, or the `Dockerfile`). Vercel is only one way to run it.
Everything the Vercel setup does also works on one Linux box, including customer websites on their own domains.
The longer AWS plan (ALB, ECS, RDS) is in `docs/DEPLOY-AWS.md`.

## The simple way: one box with Docker + Caddy (about ₹1,000–2,500 a month)
1. **Server.** An AWS Lightsail or EC2 instance in Mumbai (`ap-south-1`), Ubuntu 24.04, 2 GB RAM or more.
   Any VPS (Hetzner, DigitalOcean, Hostinger) works the same. Open ports 22, 80 and 443 only.
2. **Install.** `sudo apt install -y docker.io docker-compose-v2 git`, then `git clone` this repo.
3. **Env file.** `cp .env.example /etc/aidentify.env`, `chmod 600`, and fill in the list below.
4. **DNS for the app.** Point `app.<yourbrand>` (an A record) at the server's IP.
   Optional: point `sites.<yourbrand>` at it too, and use it as `SITES_CNAME_TARGET`.
5. **Start.**
   `APP_DOMAIN=app.<yourbrand> EMAIL=you@<yourbrand> POSTGRES_PASSWORD=<long random> docker compose -f deploy/vps/docker-compose.yml up -d --build`
   - The database tables are created on first start. These are the same migrations Vercel runs.
   - Check that `https://app.<yourbrand>/api/health` says `"ok": true`.
6. **Move the data from Neon (optional).** Run `node scripts/db-backup.mjs` against the old `DATABASE_URL`, then restore it into the new Postgres. See `docs/BACKUPS.md`.
7. **Scheduled jobs.** `server.js` runs routines every minute by itself, so you don't need cron. `AIDENTIFY_WORKERS=off` turns this off, for a test copy.
8. **Updates.** `git pull && docker compose -f deploy/vps/docker-compose.yml up -d --build`.

## Customer domains (their websites)
- In Website › Domain, the customer types their domain and sees two records:
  - `A @ → SITES_SERVER_IP`
  - `CNAME www → SITES_CNAME_TARGET`
- The app checks DNS every 20 seconds. Once the domain points here, `server.js` serves that site for that Host header.
- Caddy issues HTTPS for the domain the first time someone opens it. It asks `GET /api/sites/tls-ask?domain=…` first, and only connected, published domains get a certificate.
- Free sites need nothing: they live at `https://app.<yourbrand>/s/<slug>`.
  - Optional later: free subdomains. Set `SITES_DOMAIN=<yourbrand-sites>` with a wildcard `*` A record. Wildcard HTTPS then needs a DNS-challenge Caddy build.

## Chief's browser and web search

- **Web search** works everywhere. It tries DuckDuckGo first (free). DuckDuckGo blocks most cloud servers (Vercel and
  AWS get a 403 or a challenge page), so it then uses Perplexity Sonar through OpenRouter (`OPENROUTER_API_KEY`,
  about US$0.005 a search, ~1.5 credits for the customer). Optional: `TAVILY_API_KEY` (free tier, 1,000 searches a
  month) is tried first when set. `WEB_SEARCH_MODEL` changes the model; `WEB_SEARCH_FALLBACK=off` turns the paid
  fallback off.
- **The live browser ("Chief's computer")** needs a real Chromium, so it can't run on Vercel. On our own server it
  works: the Docker image needs Chromium (`npx playwright install --with-deps chromium` in the Dockerfile, or set
  `BROWSER_EXECUTABLE=/usr/bin/chromium`), at least 2 GB RAM, and optionally `BROWSER_PROFILE_DIR=/data/browser` on a
  volume so sign-ins are kept. `BROWSER=off` hides it.

## Env list
| Name | What it is |
|---|---|
| `APP_URL` | `https://app.<yourbrand>`, the app's own address |
| `SESSION_SECRET` | `openssl rand -hex 32` |
| `DATABASE_URL`, `DATABASE_SCHEMA` | Postgres (the compose file sets the URL) |
| `CRM_DATABASE_URL`, `CRM_DB_SCHEMA` | the CRM's Postgres (can be the same database with schema `crm`) |
| `CRON_SECRET` | protects `/api/cron/tick` |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | the platform admin (Admin section, Payments) |
| `OPENROUTER_API_KEY` | platform AI key, with a spend limit set on openrouter.ai |
| `OPENROUTER_PROVISIONING_KEY` | gives each customer a capped sub-key (optional) |
| `AI_PROVIDER=openrouter`, `AI_MOCK=off` | real AI |
| `AI_CREDITS=on` | credits on (on Vercel they are on by default) |
| `OPENROUTER_MODEL` | default model, e.g. `anthropic/claude-haiku-5.5` |
| `UPI_VPA`, `UPI_PAYEE_NAME` | where plan and credit-pack payments go, and the name shown in the UPI app |
| `SITES_SERVER_IP`, `SITES_CNAME_TARGET` | the targets of customers' DNS records |
| `APP_HOSTS` | extra host names that are the app itself (comma list) |
| `SITES_DOMAIN` | optional, for free subdomains |
| `BRAND_NAME` | the brand shown in the app |

**Never commit the env file.** Back up Postgres every night (`docs/BACKUPS.md`).
