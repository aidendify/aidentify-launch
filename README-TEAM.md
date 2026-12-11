# AIdentify v2.15.12 — test it on your computer

You need **Node.js 20 or newer** (https://nodejs.org → LTS → install with the defaults). PostgreSQL is **not** needed.

## Start it (first time, ~5 minutes)
1. Unzip this folder to **Desktop** or **Documents** (not inside OneDrive, not inside the zip itself).
2. In the AaaS folder, make a copy of `.env.example` and name the copy `.env`.
   (Windows: show file extensions first: File Explorer → View → Show → File name extensions.)
3. Open a terminal in the AaaS folder: in File Explorer click the address bar, type `powershell`, press Enter.
4. Run `npm install`  (once; takes a minute or two).
5. Run `npm start`  and leave that window open.
6. Open **http://localhost:3000/Aesthetic** in Chrome → **Create account** → then **Sign in**.

Next time: open the terminal in the folder and run `npm start` again (steps 5–6).
Stop it: click the terminal window and press **Ctrl + C**.

## Good to know
- Your accounts and test data stay on your own computer, in the `data` folder. Don't delete that folder.
- **Explore the sample business** on the sign-in page opens a ready-made demo with sample customers.
- AI drafting (Chief, replies, posts) needs an AI key in `.env` (`ANTHROPIC_API_KEY` or `OPENROUTER_API_KEY`).
  Ask Phanindra for a test key. Never share keys in chat or email.
- "Continue with Google" needs `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` in `.env`. Without them, use email + password.
- A red "DATABASE PROBLEM" box in the terminal only matters if you set `DATABASE_URL`; see FIX-SIGNIN.md.

## Something wrong?
- "npm is not recognised": install Node.js (above), close and reopen the terminal.
- "Port 3000 is in use": another copy is running. Close it, or set `PORT=3001` in `.env` and open localhost:3001.
- Send Phanindra a screenshot of the page **and** the terminal window.
