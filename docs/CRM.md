# AIdentify CRM

Ported into AIdentify Launch. A published website's contact form creates a business here (`source` starts with `Website form:`).

The CRM inside AIdentify: businesses and their handles, a sales pipeline, outreach with daily caps and copy rules,
an inbox, a dashboard, demo booking, lead forms and webhooks. Data lives in relational Postgres (schema `crm`).

## Run it

```bash
sudo pg_ctlcluster 16 main start                 # local Postgres 16 (not started automatically on the box)
export CRM_DATABASE_URL=postgres://crm:crm_local_dev@127.0.0.1:5432/aidentify_crm CRM_DB_SCHEMA=crm
npm run crm:migrate                               # creates or upgrades the schema (safe to re-run)
node server.js                                    # app at /crm, API at /api/crm/v1
```

On the box: `/workspace/crm-run/start.sh` starts it on http://127.0.0.1:3100/crm.

Settings (environment):

| Variable | Meaning |
|---|---|
| `CRM_DATABASE_URL`, `CRM_DB_SCHEMA` | Postgres connection and schema. Without them the CRM answers 503 `crm_off`. |
| `CRM_EMAIL_TRANSPORT=smtp` + `CRM_EMAIL_LIVE=yes` + `GMAIL_USER` / `GMAIL_APP_PASSWORD` (or `SMTP_HOST`) | Real email. Without both flags, approved emails go to a local sink file (`CRM_EMAIL_SINK`). |
| `CRM_EMAIL_FROM` | Sender, default contact.aidentify@gmail.com. |
| `CRM_GMAIL_FIXTURE` | File of connector-shaped messages for `POST /email/sync {"provider":"fixture"}`. |
| `CRM_CALENDAR_SYNC` | `none` (default) or `fixture`. Google Calendar is a later provider behind the same interface. |
| `CRM_RATE_LIMIT`, `CRM_PUBLIC_RATE_LIMIT` | Requests per minute per signed-in person / key (600) and per IP on public pages (20). |

## Import from the Google Sheet

```bash
npm run crm:import -- --snapshot /path/sheet-snapshot.json --owner contact.aidentify@gmail.com --report dry.json          # dry run
npm run crm:import -- --snapshot /path/sheet-snapshot.json --owner contact.aidentify@gmail.com --apply --report real.json  # real
```

Reads a snapshot of the four tabs (Leads, Today's Focus, DM targets, Social leads); never writes to the Sheet.
One transaction; a dry run rolls back. Re-running adds nothing.

## Features

- **Businesses**: handles (email, phone, WhatsApp, Instagram, Facebook, LinkedIn, X, website) with validity, contacts,
  tags, custom fields, filters, saved smart lists, CSV export, duplicate detection and merge.
- **Pipeline**: board with drag and drop, editable stages, every move on the timeline.
- **Outreach**: touches with channel and account, warm-up rule, per-channel daily caps, copy rules, drafts and
  approvals, Day 0 / 3 / 7 sequences that stop on reply and close after the last step, email sending, reply / bounce /
  auto-reply matching, WhatsApp click-to-send links, tasks.
- **Inbox**: DM, WhatsApp and email replies in one place, unread state, reply drafts; CLINIC / DEMO / RECALL comment triggers.
- **Dashboard and daily brief**: funnel, touches per day per channel, reply rate by channel and category, caps.
- **Booking and forms**: public booking page `/crm/book/<slug>` and lead form `/crm/f/<slug>` (embeddable, spam honeypot),
  bookings move the business to Demo booked and add a task.
- **Webhooks**: signed (HMAC-SHA256) event delivery with a delivery log; private addresses refused.
- **Access**: AIdentify sign-in (owner = admin, members = write) or scoped API keys; every write is in the audit log.

Routine integration: see `docs/CRM-ROUTINE-API.md`.

## Tests

```bash
npm run test:crm        # CRM only (needs the local test database aidentify_crm_test)
npm test                # everything
npm run crm:load        # 10,000 businesses, timed API calls (p95 budget 300 ms)
```
