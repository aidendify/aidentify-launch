# AIdentify Launch demo

No Vercel token, platform domain, or AI key is required for this path. The server uses a local draft when AI is mocked, and PGlite for the CRM when `CRM_DATABASE_URL` is unset.

```bash
npm install
AI_PROVIDER=mock AI_MOCK=on npm start
```

Open http://localhost:3000

1. **Landing.** The prompt says "Describe your business or idea". Pick the Cafe template or type: `A neighbourhood cafe in Pune called Bright Bean that serves filter coffee and cardamom buns`. Choose **Build my website**.
2. **Account.** Enter your name, email, and a password of at least 8 characters. Continue.
3. **Preview.** The right side shows the Bright Bean page. In the chat box type `change the headline to Morning light` and press Update. Open **Version history** to see the earlier copy.
4. **Publish.** Press **Publish**. The note says it is waiting. Press **Approve**. The site is then on `bright-bean.localhost` (or whatever slug you were given) and at `/s/<slug>`.
5. **Projects.** Open **Projects** in the sidebar. The site is a card. The box under it sends you back to the builder.
6. **Lead.** Open `/s/<slug>`, send the contact form with a name and email. Open **Dashboard**. The lead is listed. **Open the CRM** shows the same person as a business.
7. **AI Team.** Open **AI Team**. Every industry is open (dental, real estate, and the rest). **Bot Mode** opens the full workplace. **Classic home** opens the original owner app. Set `AI_TEAM_UNLOCKED=false` if you need the lock back.
8. **Settings.** Open **Settings** for profile, workspace, domains, plan and usage, integrations, and team. No prices are shown.

Custom domain, in **Settings → Domains**: type a domain you own, **Show DNS records**, **Connect domain**, then **Approve domain**. Add the CNAME and A/ALIAS records at your DNS host, then **Check DNS**. Until `VERCEL_TOKEN` and `VERCEL_PROJECT_ID` are set, nothing is created in Vercel. The app still serves the host after the records match and you approved the change.

To exercise a real model, set `OPENROUTER_API_KEY` and do not set `AI_PROVIDER=mock`. The first description spends one completion. The same description again is served from the cache.
