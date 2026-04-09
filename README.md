# TrendPods

Daily AI news digest. Fetches curated AI builder content every morning, generates a 400-word summary with Claude, and sends it to your inbox.

Runs on an existing Amazon Lightsail Ubuntu instance via cron. Zero new infrastructure. Zero new monthly cost (uses your Claude Pro plan).

---

## How it works

```
cron: 0 0 * * *  (= 8:00am UTC+8 daily)
        ↓
npx tsx src/index.ts
        ↓
fetch feed-blogs.json + feed-podcasts.json   (GitHub CDN, parallel)
        ↓
save raw JSON → logs/feeds/YYYY-MM-DD/
        ↓
claude --print [style.md + today's content]
        ↓
save digest.md → logs/feeds/YYYY-MM-DD/
        ↓
Resend API → your inbox
        ↓ (on any error)
Resend API → alert email with error message
```

Data source: [`zarazhangrui/follow-builders`](https://github.com/zarazhangrui/follow-builders) — a curated feed of AI builder blogs and podcasts, updated daily.

---

## Prerequisites

On your Lightsail Ubuntu instance:

- Node.js 18+ (`node -v`)
- npm (`npm -v`)
- Claude Code CLI (`claude --version`)
- A [Resend](https://resend.com) account (free tier: 3,000 emails/month)

Install Claude Code if not already installed:
```bash
sudo npm install -g @anthropic-ai/claude-code
```

---

## One-time setup

```bash
# SSH into your Lightsail instance
ssh ubuntu@your-lightsail-ip

# Clone the repo
git clone https://github.com/OliviaL26/TrendPods.git
cd TrendPods

# Install dependencies
npm install

# Create your .env file
cp .env.example .env
nano .env
```

Fill in `.env`:
```bash
RESEND_API_KEY=re_your_key_here
RECIPIENT_EMAIL=you@example.com
RESEND_FROM=TrendPods <onboarding@resend.dev>
```

---

## Authenticate Claude (headless server)

Claude Code needs a one-time browser auth. On a headless server, this works like this:

```bash
claude
```

It will print a URL. Copy it, open it in your browser on your local machine, and approve the login. The token is saved to `~/.claude/` on the server and persists for several weeks.

Test it:
```bash
claude --print "say hello"
# → should print a response
```

When the token eventually expires (you'll get a failure alert email), SSH in and run `claude` again.

---

## Test before scheduling

Run the digest manually to check everything works:

```bash
npm start
```

You should receive an email within 60 seconds. If anything fails, you'll get an alert email with the error message instead.

---

## Set up cron (daily at 8am UTC+8)

```bash
crontab -e
```

Add this line:
```
0 0 * * * cd /home/ubuntu/TrendPods && npx tsx src/index.ts >> logs/cron.log 2>&1
```

`0 0 * * *` means midnight UTC, which is 8am UTC+8. Cron survives reboots automatically.

To verify it was added: `crontab -l`

---

## Updating after code changes

```bash
# On Lightsail
git pull && npm install
# npm install only needed if package.json changed
```

No rebuild step. `tsx` runs TypeScript directly. Edit code or `config/style.md`, pull, and the next morning's email uses the new version.

---

## Customize the digest style

Edit `config/style.md` — no rebuild needed. This file is the prompt template sent to Claude.

Default structure: Today's Theme → Key Stories (3-5 bullets with links) → Builder Insight → Links

Changes take effect the next time the script runs.

---

## Historical lookback

Every daily run saves three files to `logs/feeds/YYYY-MM-DD/`:
- `blogs.json` — raw blog feed
- `podcasts.json` — raw podcast feed
- `digest.md` — the summary that was emailed

For a monthly or 6-month retrospective:
```bash
npm run lookback -- --range 6months
# Sends you a "what ideas actually shipped" analysis email
```

---

## File structure

```
TrendPods/
├── src/
│   ├── index.ts          # daily digest runner
│   └── lookback.ts       # manual retrospective tool
├── config/
│   └── style.md          # prompt style — edit freely, no rebuild needed
├── logs/
│   └── feeds/
│       └── YYYY-MM-DD/
│           ├── blogs.json
│           ├── podcasts.json
│           └── digest.md
├── scripts/
│   └── setup.sh          # guided first-time setup
├── .env                  # secrets (gitignored — never commit)
├── .env.example          # template
├── package.json
├── tsconfig.json
├── .gitignore
└── LICENSE
```

---

## Cost

| Service | Cost |
|---------|------|
| Lightsail instance | Already paying |
| Claude Code CLI | Included in Pro plan |
| Resend (30 emails/month) | Free tier |
| GitHub CDN (feed fetch) | Free |
| **Total new cost** | **$0.00/month** |

---

## Failure handling

If anything fails (GitHub CDN down, Claude auth expired, Resend error), you get an alert email:

```
Subject: TrendPods — Error
Body: TrendPods failed today.
      Error: [exact error message]
      Check logs on Lightsail: ~/TrendPods/logs/
```

Cron output also logs to `logs/cron.log` for manual inspection.

---

## v2 ideas (deferred)

- Podcast / TTS audio generation
- Apple Podcasts / Spotify distribution
- HTML email formatting
- Web dashboard for browsing history
- Multiple feed sources
- `generatedAt`-based dedup
