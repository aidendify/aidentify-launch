# AI keys

Owners never see, enter or pay for an AI key. The application's own key (set in `.env` or Settings by whoever runs the server) serves every owner, so AI is included in both plans (`lib/pricing.js`). Whoever runs the server pays the provider, so the limits below matter.

## How an owner gets AI
1. Nothing to do. There is no key screen for owners (onboarding is a chat with Chief, and setup has no key step).
2. The server key is read from the provider variable (`OPENROUTER_API_KEY`, `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `XAI_API_KEY`, `GOOGLE_AI_API_KEY`, `AWS_BEARER_TOKEN_BEDROCK`). `keyyy` (see `.env.example`), an empty value or another obvious placeholder counts as **not set**: the app then answers from records and templates and shows no provider error. Replace `keyyy` with the real key to switch AI on.
3. Every agent call for an owner uses the server key, counted per owner against the daily allowance below. A key saved through `POST /api/ai/key` (agency or staff accounts) is used instead of the server key and is not limited.
4. With no real server key, AI-written drafts fall back to ready-made templates; nothing dead-ends. A server key the provider refuses (401) falls back the same way for drafts. Set `OWNER_AI_BYOK_ONLY=1` to bring back the old rule (each owner saves their own key; without one, calls return 403 `needs_ai_key`).
5. `CLINIC_DEMO_PLATFORM_KEY=1` only matters with `OWNER_AI_BYOK_ONLY=1`: it lets the sample business use the server key and the screen says **Demo key, demo only**.

Keys are never logged or returned by any API.

## AI credits and plans (PLAN-1)
Every owner has a credit wallet (`as_credits:<email>`, `lib/credits.js`). It is what stops AI, so the platform key cannot be drained.

| Plan | Price (ex GST) | Credits | AI cost if all used* |
| --- | --- | --- | --- |
| Free | ₹0 | 50, one time per account, never refills | $0.125 |
| Standard | ₹499 / month | 500 / month | $1.25 (about 22% of the price) |
| Premium | ₹1,499 / month | 2,500 / month | $6.25 (about 37%) |
| Agency | ₹4,999 / month | 5,000 / month, shared by 5 client workspaces | $12.50 (about 22%) |

*At `CREDIT_USD=0.0025`. **One credit is a fixed amount of real cost**, not a token count, so the limit holds whatever model is set. Each call is
debited from the cost OpenRouter reports (`usage.cost`), else a $3 / $15 per million token estimate. Pictures are a flat `IMAGE_COST_USD`
(default 0.03 = 12 credits). The wallet also counts tokens in and out and calls, shown in Settings > Usage and by `GET /api/credits`.

- **Order of use:** the free trial, then the monthly allowance, then extra credits. Monthly credits reset on the 1st (`APP_TIMEZONE`, default IST)
  and unused ones do not carry over. The trial and extra credits never reset.
- **When nothing is left** (under one credit) AI calls return 402 `credits_exhausted` and no provider call is made. Free: "Upgrade to keep going."
  Paid: "They reset on 1 January, or you can buy extra credits." The rest of the app keeps working. A run already in progress can finish; the
  overshoot is at most one call, and the balance is never shown below zero.
- **Counted:** owners on the platform key (chat, agents, drafts, website builds, pictures). **Not counted:** staff, owners who use their own provider key,
  the mock AI (unless `CREDITS_ENFORCE=1`), and background routines that run with no owner email. An agency client spends the agency owner's shared wallet.
- **Counting only starts with a real platform key** (or `CREDITS_ENFORCE=1`). With the placeholder `keyyy` nothing is spent, so nothing is debited.
- **Nothing is paid inside the app yet.** "Request Standard / Premium / Agency" and "extra credits" save a request (`as_creq:<email>`); an admin sees
  them at `GET /api/credits/requests` and activates them with `POST /api/credits/grant {email, plan?, add?}`. Extra-credit packs (250 for ₹299, 1,000 for
  ₹999, 3,000 for ₹2,499) are proposed prices in `lib/pricing.js` `EXTRA_PACKS`.
- **Company test accounts:** `COMPLIMENTARY_EMAILS` (server env, comma list) makes those accounts read as Agency (5,000 credits a month, 2,500 leads, 5 workspaces, site publishing) with the normal allowance, not unlimited. Register the account yourself right after setting it: signup does not verify email ownership.
- **Opening the owner app costs nothing:** the Chief workplace used to write each agent's knowledge base with the AI at first sign-in (5 calls per new
  account). That seed now uses the no-AI starter base.
- **Tune it:** `CREDIT_USD` (smaller = stingier), `IMAGE_COST_USD`, and the everyday model (`OPENROUTER_MODEL`). On a Sonnet-class model ($3/$15 per million) one
  3,000-in / 600-out turn is about $0.018, roughly 7 credits (free trial about 7 turns, Standard about 70 a month). A cheaper tool-calling model makes the
  same turn 2 to 3 credits. These are list-price estimates: check a week of real usage before selling.

## Limits on the server key
The per-owner daily allowance applies whenever the server has a real key, even with no pool budget set. The pool-wide budget and daily cap apply only when `PLATFORM_AI_BUDGET_USD` is set.

## The cap on that server key: two layers
### 1. Hard cap at OpenRouter (recommended, do this once)
OpenRouter enforces a credit limit per API key, so the demo can never spend more than the limit even if the app is wrong.
1. Go to https://openrouter.ai/settings/keys and click **Create API key**.
2. Name: `aidentify-demo`. **Credit limit: 10** (USD). Reset: **No reset** (a one-off $10 pool) — or Weekly/Monthly if you want it to refill.
3. Copy the key and replace the Vercel value (never paste it into Slack or git):
   `printf '%s' "<key>" | vercel env add OPENROUTER_API_KEY production --scope aidentify --yes --force` (and `preview`), then `vercel deploy --prod --scope aidentify`.
4. Check: `curl -s -H "Authorization: Bearer <key>" https://openrouter.ai/api/v1/key` shows `limit: 10`.
An existing key's limit can also be edited on the same page (⋯ → Edit → Credit limit).

### 2. Soft cap in the app (`lib/aikeys.js`)
Spend on the shared key is recorded per call in `as_sys_aipool` (OpenRouter's real `usage.cost`; other providers are estimated
at $3 / $15 per million tokens in / out). Calls are refused with a friendly "try again tomorrow" message when:

| Env var | Default | Meaning |
| --- | --- | --- |
| `PLATFORM_AI_BUDGET_USD` | unset (off) | Total shared budget. Set to `10` on the demo. Turns the soft cap on. |
| `PLATFORM_AI_STOP_AT` | `0.95` | Stop at this fraction of the budget (one call can overshoot). |
| `PLATFORM_AI_DAILY_USD` | `2` | Shared pool per day (IST), so $10 lasts at least 5 days. |
| `PLATFORM_AI_USER_DAILY_CALLS` | `60` | Model calls per owner per day on the server key (one chat can be a few calls). Applies even with no budget. |
| `PLATFORM_AI_USER_DAILY_USD` | `0.5` | Spend per owner per day on the server key. Applies even with no budget. |

Staff accounts skip the per-customer limits but still count toward the total and daily pool. Routines and public pages count
toward the pool too. BYOK users are not limited.
