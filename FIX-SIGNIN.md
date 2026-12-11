# Fix "password authentication failed for user aidentify" (v2.15.12)

**What was wrong:** the app's `.env` file says the database login `aidentify` has one password, but PostgreSQL on
this computer has a different one. Every sign-in (email and Google) needs the database, so every sign-in failed.

## Steps (5 minutes)
1. Close the window where `npm start` is running (press **Ctrl + C**).
2. Unzip this patch **into your AaaS folder** and choose **Replace** for every file. (Your `.env` is not touched.)
3. Open a terminal in the AaaS folder (in File Explorer: click the address bar, type `powershell`, press Enter).
4. Run:  `npm run db:fix`
   - It checks the database login.
   - If it asks for **"PostgreSQL admin password"**, type the password you chose when you installed PostgreSQL
     (user `postgres`). Letters show as `*`. Press Enter.
   - You should see: `✓ The app can log in to PostgreSQL now.` and `Done.`
5. Run:  `npm start`  and open http://localhost:3000/Aesthetic — sign in works.

## If something still goes wrong
- "PostgreSQL is not running": press Win + R, type `services.msc`, find `postgresql-x64-…`, click **Start**, then step 4 again.
- "wrong admin password": you need the `postgres` password from the PostgreSQL install. If nobody knows it,
  reinstalling PostgreSQL resets it.
- Even before step 4, sign-in now works: the app keeps accounts on this computer (data/kv.json) and prints a red
  "DATABASE PROBLEM" box in the npm start window. `npm run db:fix` later copies those accounts into PostgreSQL.

## Google sign-in on this computer
Needs `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` in `.env` (check both are filled in), and in Google Cloud Console →
Credentials → your OAuth client → Authorised redirect URIs: `http://localhost:3000/api/auth/google/callback`.
