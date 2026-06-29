# Deploying the Ektara backend to Render (free tier)

This backend is what makes "formatted text" and "summary" actually AI-generated,
using your OpenAI API key. It needs to run somewhere reachable from the internet
so your `ektara.html` file (opened on any device) can call it.

## 1. Get an OpenAI API key
1. Go to https://platform.openai.com and sign up / log in.
2. Go to **Dashboard → API keys → Create new secret key**.
3. Copy it somewhere safe — you won't be able to see it again.
4. Go to **Settings → Billing** and add a payment method + a small spending limit
   (e.g. $5–10/month) so you're never surprised by a bill. `gpt-4o-mini` is cheap —
   a typical journal entry costs a small fraction of a cent.

## 2. Put the backend code in its own GitHub repo
1. Create a new GitHub repository (e.g. `ektara-backend`).
2. Upload these files into it: `server.js`, `package.json`, `.gitignore`.
   **Do NOT upload a real `.env` file** — `.gitignore` already excludes it, but
   double-check before pushing.

## 3. Deploy on Render
1. Go to https://render.com and sign up (free tier is fine to start).
2. Click **New + → Web Service**.
3. Connect your GitHub account and select the `ektara-backend` repo.
4. Fill in:
   - **Name**: `ektara-backend` (or anything you like)
   - **Region**: closest to you
   - **Branch**: `main`
   - **Build Command**: `npm install`
   - **Start Command**: `npm start`
   - **Instance type**: Free
5. Under **Environment Variables**, add:
   - `OPENAI_API_KEY` = (the key you copied in step 1)
   - `APP_SHARED_SECRET` = (optional but recommended — any random string, e.g. generate
     one by running `node -e "console.log(require('crypto').randomBytes(24).toString('hex'))"`
     on your computer. This stops strangers who find your backend URL from using your
     OpenAI credits. If you set this, you'll also paste the same value into `ektara.html`
     in step 4 below.)
6. Click **Create Web Service**. Render will build and deploy it — takes a minute or two.
7. Once live, Render gives you a URL like:
   `https://ektara-backend-xxxx.onrender.com`

## 4. Point the frontend at your backend
Open `ektara-ai-prototype.html` and find these lines near the top of the `<script>` block:

```js
const BACKEND_URL = 'http://localhost:3001';
const APP_SHARED_SECRET = '';
```

Replace `BACKEND_URL` with your real Render URL, e.g.:

```js
const BACKEND_URL = 'https://ektara-backend-xxxx.onrender.com';
```

If you set `APP_SHARED_SECRET` on Render in step 3, paste the exact same value here too:

```js
const APP_SHARED_SECRET = 'the-same-random-string-you-set-on-render';
```

Save the file. Voice/text entries will now be formatted and summarized by GPT for real.

## Notes on the free tier
- Render's free web services "spin down" after periods of inactivity and take
  ~30-50 seconds to "wake up" on the next request. The first entry you save after
  a quiet period may feel slow — that's normal, not a bug.
- This setup is fine for a prototype/demo. Before real users rely on it, you'll
  want: rate limiting, authentication between the frontend and backend (right now
  anyone who finds your backend URL could call it and spend your OpenAI credits),
  and a real database instead of browser localStorage.
