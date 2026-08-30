# Relay — multi-agent orchestrator (free-tier edition)

A console that takes one idea, picks a "leader" from whichever free-tier AI
CLI you're logged into, splits the work, and hands pieces to the other
connected tool. Built to run on free tiers only — no API keys, no paid
subscriptions required.

## Why this isn't all on Netlify

Netlify is excellent for the **frontend** (this repo's `frontend/` folder
builds to a static site with no problem). It can't host the **backend**,
though, and that's not a configuration issue — it's structural:

- The backend shells out to CLI tools (Codex CLI, the Antigravity/Gemini
  CLI) that stay signed in via an OAuth session file written to disk after a
  one-time interactive login.
- Netlify Functions are stateless and short-lived (seconds, not persistent)
  — there's no disk to hold that session between calls, and no way to run an
  interactive browser-based login flow inside one.

So the split is:

- **`frontend/` → Netlify.** Static React dashboard.
- **`backend/` → anywhere with a persistent process and a real shell.**

### Free option: GitHub Codespaces

This repo includes a `.devcontainer/` so you can run the backend for free in
a Codespace:

1. Push this repo to GitHub, open it, click **Code → Codespaces → Create
   codespace on main**.
2. The container auto-installs Codex CLI and Antigravity CLI
   (`.devcontainer/setup.sh` runs on creation).
3. In the Codespace terminal, finish the two logins by hand (Codespaces
   can't click through an OAuth screen for you):
   ```
   codex login
   agy
   ```
4. `cd backend && npm start`. Port 8787 is already set to public visibility
   in `devcontainer.json`, so Codespaces gives you a public forwarded URL —
   copy it into Netlify's `VITE_API_URL`.

Every time you reopen the Codespace, run `npm run doctor` (inside
`backend/`) before `npm start`. It checks both CLIs are installed, checks
that a saved login still exists, and confirms the exact flags this project
depends on (`codex exec --sandbox`, `agy -p`) are still present in each
tool's own `--help` output — all without spending any of today's free-tier
quota. It prints exactly which command to run for anything that's missing
(`codex login`, `agy`, or a note that a flag may have changed upstream).

**The honest limits of this path:** personal accounts get 120 core-hours/month
(≈60 clock-hours on the default 2-core machine), and a Codespace auto-stops
after ~30 minutes idle — which kills the backend process and both CLI
sessions until you reopen it and run `npm start` again. Fine for building and
testing live; not a real 24/7 host. If you outgrow it, move `backend/` to
your own always-on machine or a small VPS — same code, just start it with
`npm start` there and re-run the two `codex login` / `agy` logins once.

### Always-on option: your own machine or a VPS

Run `backend/` on your own laptop/desktop or a small VPS ($4–6/mo). This is
also where you'd run `codex login` and `agy` once, interactively, so the
CLIs have a saved session for the backend to reuse. If testing locally
before you have a VPS, point Netlify's `VITE_API_URL` at a tunnel (e.g.
`cloudflared tunnel` or `ngrok`) into your machine.

## What's actually free here

Checked directly against each provider's own docs/help center:

| Provider | Free path | Real limit |
|---|---|---|
| Codex CLI | Sign in with a ChatGPT account — Free, Go, Plus, Pro, Business, Edu, and Enterprise all include Codex | Usage allowance is small on Free/Go; even paid users report hitting limits after a handful of prompts |
| Gemini (Antigravity CLI, `agy`) | Sign in with a Google account | ~20 agent requests/day during the current public preview |
| Claude | **No automated free path.** Claude Code is excluded from the free Claude.ai plan entirely | Requires Pro/Max, or an API key with a one-time ~$5 trial credit |

Claude is wired into the dashboard as a visible, honest "manual only" tile —
the router never assigns it automated work. If you want Claude in the loop,
either add a Pro/Max plan (then it's a small adapter change to give it a
real `run()`), or keep using its free chat app by hand and pasting results
in.

These names, flags, and limits move fast — re-check `agy --help` and
`codex --help` on your machine, and each provider's pricing page, before
relying on any specific number here.

## Setup

### Backend

```bash
cd backend
cp .env.example .env    # adjust paths/flags if your install differs
npm install

# One-time, interactive, on this machine (skip if using the Codespace setup
# script above, which installs both CLIs for you):
npm install -g @openai/codex
curl -fsSL https://antigravity.google/cli/install.sh | bash
codex login
agy              # first run triggers Google Sign-In

npm start        # listens on :8787 by default
```

`GET /health` should return `{ "ok": true }`. `GET /api/providers/status`
shows which CLIs are logged in and how much free quota is left today.

### Frontend (Netlify)

```bash
cd frontend
npm install
npm run dev              # local dev, defaults to http://localhost:8787
```

For Netlify itself:
1. Push this repo to GitHub/GitLab/Bitbucket, connect it in Netlify.
2. Netlify reads `frontend/netlify.toml` automatically (base dir, build
   command, publish dir already set).
3. In Site settings → Environment variables, set `VITE_API_URL` to your
   backend's public URL (the VPS/tunnel address from above).
4. Deploy.

## How routing works now

`backend/llmRouter.js` asks one of the connected agents to decide, in its
own words, who leads and how (or whether) to split the task — instead of
guessing from keywords:

- If only one provider is connected, this step is skipped entirely — there's
  no decision to make, so no quota is spent on it.
- Otherwise, the routing question goes to whichever connected provider has
  **more** quota to spare today, specifically so the decision-making call
  doesn't eat into the scarcer provider's daily cap.
- That agent is asked to return a single JSON object naming a leader and,
  only if the task genuinely has two separable parts, a helper with its own
  sub-instruction. The frontend shows its one-sentence reasoning under the
  handoff track.
- If the response isn't parseable JSON, names a provider that isn't
  connected, or the call errors/times out, it falls back to
  `backend/router.js` — the original keyword-based rules — so a bad response
  never blocks the task.

Worth knowing: this makes routing cost one real request from whichever
provider answers it, on top of the request(s) the actual work takes. That's
a deliberate trade — a better split usually saves more than one request's
worth of wasted work — but it means a two-agent task now costs at minimum
2 requests (1 routing + 1 execution) rather than 1.

## Files

```
backend/
  server.js         Express app, task orchestration, SSE log streaming
  llmRouter.js        LLM-based leader selection + task splitting
  router.js            Rule-based fallback used when the LLM call fails
  quota.js              Daily free-tier request counter per provider
  doctor.js               Post-restart health check (installed, logged in, flags OK)
  adapters/
    gemini.js         Antigravity/Gemini CLI adapter
    codex.js           Codex CLI adapter
    claude.js           Manual-only stub (no free automated path)
    procRunner.js       Shared subprocess spawn/stream helper
frontend/
  src/App.jsx           Dashboard: status tiles, task console, live log, result
  src/styles.css        Mission-control visual styling
  netlify.toml           Netlify build config
```
