# AIdentify CRM: API calls for each routine (P6 hand-off)

This is the contract the five routines move to when P6 (rewiring) happens. Nothing here is wired yet:
the routines still read and write the Google Sheet. Every call below is covered by the automated tests in
`test/crm-*.test.mjs`.

## Basics

- Base URL: `${CRM_BASE}/api/crm/v1` (on the box today: `http://127.0.0.1:3100/api/crm/v1`).
- Auth: `Authorization: Bearer crmk_<prefix>_<secret>`. Make **one key per routine** in Settings → API keys
  (or `POST /keys` while signed in). Scopes: `read` (GET only), `write` (records, touches, drafts), `admin`
  (settings, fields, calendars). Keys are shown once, stored hashed, and can be revoked.
- JSON in, JSON out. Errors look like `{"error":"cap_reached","message":"..."}` with a 4xx status.
- Rate limit: 600 requests per minute per key (429 `rate_limited` with `retryAfter` seconds).
- Idempotency: every touch a routine logs should carry an `idem_key` (for example `ig:<business_id>:<YYYY-MM-DD>:dm_first`).
  Re-sending the same key returns `{"duplicate": true}` and changes nothing, so a retried run never double-logs.
- Times are ISO 8601. Daily caps and "today" are counted in India time (IST).

Rules the API enforces, so routines do not have to:

| Rule | What the API answers |
|---|---|
| First DM needs a warm-up touch at least 1 day earlier on that business (tag `warmup-exempt` skips it) | 422 `not_warmed` |
| Only one first DM per business per channel | 409 `already_sent` |
| Daily caps per channel (Instagram 10, LinkedIn connects 10, LinkedIn 5, Facebook 5, X 5, email 15) | 429 `cap_reached` |
| Copy rules: no link in a first DM before they reply, no "free", no em-dash, no prices, no vendor names, no unbacked numbers | 422 `lint_failed` with `problems[]` |
| A reply (DM, email or WhatsApp) moves the business to Replied and stops its sequences | automatic |

## 1. lead-sheet-processor-8-15 (new research → CRM)

For each researched lead in the daily document:

```bash
curl -s -X POST "$CRM/businesses" -H "Authorization: Bearer $KEY_LEADS" -H 'content-type: application/json' -d '{
  "upsert": true,
  "name": "Smile Dental", "category": "Clinics / Dental", "city": "Hyderabad", "area": "Madhapur",
  "priority": "High", "source": "Daily research 2026-11-22",
  "website": "https://smiledental.example", "pain_signal": "Bookings only by phone, 10 AM to 7 PM",
  "opener": "Hi Smile Dental team, ...",
  "handles": [
    {"kind": "instagram", "value": "https://instagram.com/smile.dental"},
    {"kind": "whatsapp", "value": "+91 98480 00000"},
    {"kind": "email", "value": "hello@smiledental.example", "validity": "guessed"}
  ],
  "tags": ["clinic", "batch-2026-11-22"],
  "fields": {"dm_text": "...", "email_subject": "...", "email_body": "..."}
}'
```

- `upsert: true` merges into an existing business when the phone / WhatsApp number, a handle, the website domain,
  or name + city match. The answer says `{"id": 42, "created": false, "matched_by": "website"}`.
- Optional: put it in Today's Focus with `POST /businesses/42/tags {"add": ["todays-focus"]}`.
- Check the batch: `GET /businesses?created_after=2026-11-22&limit=200` or `GET /businesses?tag=batch-2026-11-22`.
- Custom fields must exist first (`GET /fields`, admin `POST /fields {"key": "dm_text", "label": "DM text"}`).

## 2. aidentify-daily-outreach (email + WhatsApp)

```bash
# what is left today
curl -s "$CRM/caps" -H "Authorization: Bearer $KEY_OUTREACH"
# businesses with a usable email that were never emailed, clinics first
curl -s "$CRM/queue?type=email&limit=15" -H "Authorization: Bearer $KEY_OUTREACH"
# start the Day 0 / 3 / 7 email sequence for each one
curl -s -X POST "$CRM/enrollments" -H "Authorization: Bearer $KEY_OUTREACH" -H 'content-type: application/json' \
  -d '{"sequence_id": 1, "business_id": 42}'
# make today's drafts (Day 0 first emails, Day 3 and Day 7 follow-ups, close after Day 7 + 3)
curl -s -X POST "$CRM/sequences/run" -H "Authorization: Bearer $KEY_OUTREACH" -d '{}'
# → {"drafted": 12, "stopped": 0, "closed": 3, "skipped": 0}
```

- Drafts wait in **Approvals** (`GET /drafts?status=pending`). Phanindra approves in the CRM; approving an email
  sends it from contact.aidentify@gmail.com and logs `email_sent` / `email_followup` plus the thread.
  A routine can approve only if Phanindra says so for that run: `POST /drafts/:id/decision {"decision": "approve"}`.
- Reply and bounce matching, after reading the Gmail inbox (connector-shaped messages):

```bash
curl -s -X POST "$CRM/email/sync" -H "Authorization: Bearer $KEY_OUTREACH" -H 'content-type: application/json' -d '{
  "messages": [{"id": "18c1...", "threadId": "18c0...", "from": "Dr Rao <rao@raodental.example>",
    "to": "contact.aidentify@gmail.com", "subject": "Re: Quick question", "date": "2026-11-22T10:04:00+05:30",
    "inReplyTo": "<...@aidentify>", "body": "Yes, call me tomorrow"}]
}'
# → {"replies": 1, "auto": 0, "bounces": 0, "duplicates": 0, "unmatched": 0, "skipped_own": 0}
```

  Bounces mark the address `bounced` (it is skipped from then on); auto-replies are logged without changing the stage.
- WhatsApp is click-to-send only: `GET /businesses/42/whatsapp-link?text=...` → `{"link": "https://wa.me/91...?text=...", "lint": []}`.
  After Phanindra sends it by hand: `POST /drafts/:id/mark-sent` or `POST /activities {"type": "whatsapp_sent", ...}`.

## 3. aidentify-nightly-social-dms (Instagram / Facebook / LinkedIn / X)

```bash
# who to warm up tonight (follow, like 2 posts, 1 comment)
curl -s "$CRM/queue?type=warm&channel=instagram&city=hyderabad&limit=20" -H "Authorization: Bearer $KEY_DMS"
curl -s -X POST "$CRM/activities" -H "Authorization: Bearer $KEY_DMS" -H 'content-type: application/json' -d '{
  "business_id": 42, "type": "warm", "channel": "instagram", "account": "ai.aidentify",
  "body": "followed, liked 2 posts, 1 comment", "idem_key": "ig:42:2026-11-22:warm"}'

# who is ready for a first DM (warmed 1+ day ago, not DMed on this channel, no reply yet); already trimmed to the cap
curl -s "$CRM/queue?type=dm&channel=instagram" -H "Authorization: Bearer $KEY_DMS"
# → {"type":"dm","channel":"instagram","cap":{"used":3,"limit":10,"left":7},"items":[{"id":42,"handle":"...","dm_text":"..."}]}

# check the copy before sending (optional; the log call checks it too)
curl -s -X POST "$CRM/lint" -H "Authorization: Bearer $KEY_DMS" -H 'content-type: application/json' \
  -d '{"text": "Hi Smile Dental team, ...", "channel": "instagram"}'
# after the DM is sent in the app, log it
curl -s -X POST "$CRM/activities" -H "Authorization: Bearer $KEY_DMS" -H 'content-type: application/json' -d '{
  "business_id": 42, "type": "dm_first", "channel": "instagram", "account": "ai.aidentify",
  "body": "Hi Smile Dental team, ...", "idem_key": "ig:42:dm_first"}'
```

- Stop for the night on `429 cap_reached`. Skip the business on `422 not_warmed`, `409 already_sent` or `422 lint_failed`.
- LinkedIn connection requests: `type: "connect"`, `channel: "linkedin"` (cap `linkedin_connect`).
- Replies seen in the DM inbox: see section 4 (`POST /messages`).

## 4. social-comments-notifications-watch (CLINIC / DEMO / RECALL and DM replies)

```bash
# a comment with a trigger word: creates or finds the business, moves it to Replied, adds a task due in 2 hours
curl -s -X POST "$CRM/trigger-events" -H "Authorization: Bearer $KEY_WATCH" -H 'content-type: application/json' -d '{
  "platform": "instagram", "handle": "@new.clinic.hyd", "profile_url": "https://instagram.com/new.clinic.hyd",
  "comment_text": "CLINIC please", "external_id": "ig-comment-17890000000", "city": "Hyderabad"}'
# → {"id": 7, "business_id": 130, "created_business": true, "trigger_word": "CLINIC", "stage": "Replied", "task_id": 55}

# a DM reply (or a WhatsApp reply) seen in the app: lands unread in the CRM inbox, marks Replied, stops sequences
curl -s -X POST "$CRM/messages" -H "Authorization: Bearer $KEY_WATCH" -H 'content-type: application/json' -d '{
  "channel": "instagram", "handle": "@smile.dental", "account": "ai.aidentify",
  "body": "Yes, we miss calls after 8 PM", "external_id": "ig-msg-3400000000", "at": "2026-11-22T21:15:00+05:30"}'
```

- `external_id` makes both calls idempotent (a second post returns `{"duplicate": true}`).
- Unknown handle on `/messages` → 404 `no_match`; add the business first or send `business_id`.

## 5. chief-of-staff-brief (read only)

Use a `read` key.

```bash
curl -s "$CRM/brief" -H "Authorization: Bearer $KEY_BRIEF"
# → {"date":"2026-11-22","replies_24h":[...],"triggers_24h":[...],"tasks_due":[...],"drafts":{"pending":4,"approved":1},
#    "inbox_unread":2,"caps":{...},"totals":{"businesses":126,"contacted":85,"replied":3,"bookings":1},"touched_today":14}
curl -s "$CRM/dashboard?days=7" -H "Authorization: Bearer $KEY_BRIEF"     # funnel, touches per day per channel, reply rates
curl -s "$CRM/inbox?unread=1" -H "Authorization: Bearer $KEY_BRIEF"
curl -s "$CRM/tasks?view=today" -H "Authorization: Bearer $KEY_BRIEF"
curl -s "$CRM/drafts?status=pending" -H "Authorization: Bearer $KEY_BRIEF"
```

## Webhooks (optional push instead of polling)

Settings → Webhooks (or signed-in `POST /webhooks {"url": "https://...", "events": ["reply.received", "booking.created"]}`).
Events: `business.created`, `stage.changed`, `reply.received`, `trigger.received`, `booking.created`, `form.submitted`, `draft.sent`.
Each POST carries `x-aidentify-event` and `x-aidentify-signature: sha256=<HMAC-SHA256 of the raw body with the signing secret>`.
Only public https addresses are accepted.
