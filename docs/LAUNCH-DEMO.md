# AIdentify Launch demo

The website builder and the CRM sit inside the existing AIdentify dashboard. There is one sign-in and one menu.

```bash
npm install
AI_PROVIDER=mock AI_MOCK=on npm start
```

Open http://localhost:3000

1. **Landing.** The page is the original AIdentify home. The new section says "Describe your business. Get a website." Type: `A neighbourhood cafe in Pune called Bright Bean that serves filter coffee and cardamom buns`. Choose **Build my website**.
2. **Account.** Create an account on the usual sign-in screen (name, email, password of at least 8 characters). Finish the short business setup and pick an industry. You land on the existing dashboard. The prompt is drafted into the Website screen.
3. **Website.** In the left menu, open **Website**. The left side is the chat. The right side is the live preview. Type `change the headline to Morning light` and press Update. Version history is the menu under the chat. Press **Publish**, then **Approve publish**. The site is then on `<slug>.localhost` and at `/s/<slug>`.
4. **Lead.** Open the live page and send the contact form. Open **CRM**, then **Pipeline**, and the person is a business in the shared CRM. **People** is the original contact list.
5. **Domains and usage.** Open **Settings**, then **Domains**, for the DNS records. **Usage** is the existing usage screen. Nothing on the landing page shows a price.
6. **AI Team.** **Bot Mode** (top right) is the full workplace. The Website agent is in that agent list. The industry menu (Dental clinic, Real estate, and the rest) is the same dashboard with that industry's words. `AI_TEAM_UNLOCKED` defaults to true.

`/studio`, `/projects`, `/dashboard`, `/account`, and `/team` redirect into this dashboard.

Custom domain: **Settings → Domains**, show the records, **Connect domain**, **Approve domain**, then **Check DNS**. Vercel attach needs `VERCEL_TOKEN` and `VERCEL_PROJECT_ID`. Without them the app still serves the host after DNS matches.
