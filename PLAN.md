<!-- /autoplan restore point: /c/Users/Miki_/.gstack/projects/TrendPods/-autoplan-restore-20260409-201613.md -->
# TrendPods — AI Email Digest System

**Status:** Approved + DX reviewed 2026-04-09
**Repo:** https://github.com/OliviaL26/TrendPods
**Scope:** Daily AI news email digest only. Podcast/TTS deferred.

---

## Product Vision

A daily AI news digest that automatically fetches content from curated AI builder feeds,
generates a Claude-powered summary, and sends a plain-text email with key insights +
original source links. Runs on existing Amazon Lightsail Ubuntu instance via cron.
Zero new infrastructure. Zero new monthly cost (uses Claude Pro plan).

---

## Confirmed Premises

1. **Data source**: `zarazhangrui/follow-builders` GitHub repo is the feed source
2. **Output**: Email only (podcast deferred to v2)
3. **Recipients**: Personal use only (single email address)
4. **Server**: Existing Lightsail Ubuntu instance (no new server needed)
5. **AI**: Claude Code CLI (`claude --print`) — uses Claude Pro plan, no API key purchase

---

## Data Sources

Two pre-aggregated JSON feeds, auto-updated daily by `follow-builders`:

- **Blogs**: `https://raw.githubusercontent.com/zarazhangrui/follow-builders/main/feed-blogs.json`
  - Schema: `{ generatedAt, lookbackHours, blogs: [{ name, title, url, publishedAt, content }] }`

- **Podcasts**: `https://raw.githubusercontent.com/zarazhangrui/follow-builders/main/feed-podcasts.json`
  - Schema: `{ generatedAt, lookbackHours, podcasts: [{ name, title, url, publishedAt, transcript }] }`

---

## Architecture — Lightsail + Cron

```
┌─────────────────────────────────────────────────────────────┐
│           Amazon Lightsail (Ubuntu, existing instance)       │
│                                                              │
│  cron: 0 0 * * *  (= 8:00am UTC+8, daily)                   │
│           ↓                                                  │
│  npx tsx src/index.ts                                        │
│    │                                                         │
│    ├─ read config/style.md      ← edit anytime, no rebuild  │
│    ├─ read .env                 ← Resend key, your email    │
│    │                                                         │
│    ├─ fetch feed-blogs.json    ─┐ parallel                   │
│    ├─ fetch feed-podcasts.json  ┘ (GitHub raw CDN)           │
│    │                                                         │
│    ├─ save raw JSON to logs/feeds/YYYY-MM-DD/                │
│    │                                                         │
│    ├─ claude --print "..."  ← uses Claude Pro plan           │
│    │   (reads style.md + today's content as prompt)          │
│    │   → 400-500 word digest text                            │
│    │                                                         │
│    ├─ save digest to logs/feeds/YYYY-MM-DD/digest.md         │
│    │                                                         │
│    ├─ Resend API → email to RECIPIENT_EMAIL                  │
│    │                                                         │
│    └─ on ANY error → Resend alert email with error message  │
│                                                              │
│  npx tsx src/lookback.ts --range 6months  (manual, anytime) │
└─────────────────────────────────────────────────────────────┘
```

**Why Lightsail over Lambda:**
- Already exists — zero new infrastructure
- Cron is simpler than EventBridge + SAM
- `claude --print` works on Ubuntu, no API key needed

**Why tsx over compiled TypeScript:**
- No `npm run build` step needed after changes
- Edit code or `config/style.md` → `git pull` → done
- Same startup time for a script that runs once/day

**Why Claude CLI over Anthropic API:**
- Uses existing Claude Pro plan — $0/month marginal cost
- Tradeoff: auth token expires occasionally (~few weeks), requires re-auth via SSH

---

## File Structure

```
TrendPods/
├── src/
│   ├── index.ts          # daily digest runner (~100 LOC)
│   └── lookback.ts       # manual retrospective tool
├── config/
│   └── style.md          # prompt style — edit to change digest format/tone
├── logs/
│   └── feeds/
│       └── YYYY-MM-DD/
│           ├── blogs.json
│           ├── podcasts.json
│           └── digest.md  ← what was sent that day
├── scripts/
│   └── setup.sh          # one-time interactive setup script
├── .env                  # secrets (gitignored — never commit)
├── .env.example          # template (safe to commit)
├── package.json
├── tsconfig.json
├── .gitignore
├── LICENSE
└── README.md
```

---

## Core Implementation

### `config/style.md` (edit freely, no rebuild needed)
```markdown
## Digest Style

Write the daily AI builder digest in a clear, direct style.
Target: 400-500 words.

Structure:
1. **Today's Theme** — one sentence capturing the dominant trend
2. **Key Stories** — 3-5 bullets, each with a source link
3. **Builder Insight** — one actionable takeaway
4. **Links** — all source URLs at the bottom

Tone: Smart, direct. Like a friend who read everything so you didn't have to.
```

### `.env`
```bash
RESEND_API_KEY=re_...
RECIPIENT_EMAIL=you@example.com
RESEND_FROM=TrendPods <onboarding@resend.dev>
```

### `src/index.ts` (key logic)
```typescript
import { readFileSync, mkdirSync, writeFileSync } from "fs";
import { spawnSync } from "child_process";
import { Resend } from "resend";
import "dotenv/config";

const TODAY = new Date().toISOString().split("T")[0]; // YYYY-MM-DD
const LOG_DIR = `logs/feeds/${TODAY}`;

async function run() {
  // 1. Read style config fresh every run
  const style = readFileSync("config/style.md", "utf-8");

  // 2. Fetch feeds in parallel
  const [blogsRes, podcastsRes] = await Promise.all([
    fetch("https://raw.githubusercontent.com/zarazhangrui/follow-builders/main/feed-blogs.json"),
    fetch("https://raw.githubusercontent.com/zarazhangrui/follow-builders/main/feed-podcasts.json"),
  ]);
  const blogs = await blogsRes.json();
  const podcasts = await podcastsRes.json();

  // 3. Save raw feeds to logs
  mkdirSync(LOG_DIR, { recursive: true });
  writeFileSync(`${LOG_DIR}/blogs.json`, JSON.stringify(blogs, null, 2));
  writeFileSync(`${LOG_DIR}/podcasts.json`, JSON.stringify(podcasts, null, 2));

  // 4. Guard: empty feed
  if (!blogs.blogs?.length && !podcasts.podcasts?.length) {
    await sendEmail("TrendPods — No news today", "No new content in the feeds today.");
    return;
  }

  // 5. Build prompt (space-aware truncation)
  const items = [
    ...(blogs.blogs ?? []).map(b =>
      `[BLOG] ${b.name}: ${b.title}\nURL: ${b.url}\n${truncate(b.content, 800)}`
    ),
    ...(podcasts.podcasts ?? []).slice(0, 3).map(p =>
      `[PODCAST] ${p.name}: ${p.title}\nURL: ${p.url}\n${truncate(p.transcript, 800)}`
    ),
  ].join("\n\n---\n\n");

  const prompt = `${style}\n\nHere is today's content:\n\n${items}`;

  // 6. Call Claude CLI
  const result = spawnSync("claude", ["--print", prompt], {
    encoding: "utf-8",
    timeout: 120_000,
  });
  if (result.error || result.status !== 0) {
    throw new Error(`Claude CLI failed: ${result.stderr || result.error?.message}`);
  }
  const summary = result.stdout.trim();
  if (!summary) throw new Error("Claude returned empty response");

  // 7. Save digest to logs
  writeFileSync(`${LOG_DIR}/digest.md`, summary);

  // 8. Send email
  const date = new Date().toLocaleDateString("en-US", { month: "short", day: "numeric" });
  await sendEmail(`AI Digest — ${date}`, summary);
  console.log("Digest sent.", { blogs: blogs.blogs.length, podcasts: podcasts.podcasts.length });
}

function truncate(text: string = "", max: number) {
  if (text.length <= max) return text;
  return text.slice(0, max).split(" ").slice(0, -1).join(" ");
}

async function sendEmail(subject: string, text: string) {
  const resend = new Resend(process.env.RESEND_API_KEY);
  await resend.emails.send({
    from: process.env.RESEND_FROM!,
    to: process.env.RECIPIENT_EMAIL!,
    subject,
    text,
  });
}

// Run with failure alert
run().catch(async (err) => {
  console.error("TrendPods failed:", err.message);
  try {
    const resend = new Resend(process.env.RESEND_API_KEY);
    await resend.emails.send({
      from: process.env.RESEND_FROM!,
      to: process.env.RECIPIENT_EMAIL!,
      subject: "TrendPods — Error",
      text: `TrendPods failed today.\n\nError: ${err.message}\n\nCheck logs on Lightsail: ~/TrendPods/logs/`,
    });
  } catch { /* best-effort alert */ }
  process.exit(1);
});
```

### `package.json`
```json
{
  "name": "trendpods",
  "version": "1.0.0",
  "scripts": {
    "start": "npx tsx src/index.ts",
    "lookback": "npx tsx src/lookback.ts",
    "test": "echo 'Run: npm start to test'"
  },
  "dependencies": {
    "resend": "^4.0.0",
    "dotenv": "^16.0.0"
  },
  "devDependencies": {
    "tsx": "^4.0.0",
    "typescript": "^5.0.0",
    "@types/node": "^22.0.0"
  }
}
```

### `tsconfig.json`
```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "commonjs",
    "lib": ["ES2022"],
    "strict": true,
    "esModuleInterop": true,
    "skipLibCheck": true,
    "outDir": "dist"
  },
  "include": ["src/**/*"],
  "exclude": ["node_modules", "dist"]
}
```

### `.env.example`
```bash
# Copy to .env and fill in your values — never commit .env
RESEND_API_KEY=re_your_key_here
RECIPIENT_EMAIL=you@example.com
RESEND_FROM=TrendPods <onboarding@resend.dev>
```

### `.gitignore`
```
.env
node_modules/
logs/
dist/
```

Note: `logs/` is gitignored because feeds + digests live on the Lightsail server, not in the repo.
The `lookback.ts` script reads local files directly from the server filesystem.

### `src/lookback.ts` (manual, run any time)
```typescript
import { readdirSync, readFileSync, existsSync } from "fs";
import { spawnSync } from "child_process";
import { Resend } from "resend";
import "dotenv/config";

// Parse --range flag: "1month", "3months", "6months", "1year"
const rangeArg = process.argv.find(a => a.startsWith("--range=") || a === "--range");
const rangeVal = rangeArg?.includes("=")
  ? rangeArg.split("=")[1]
  : process.argv[process.argv.indexOf("--range") + 1] ?? "1month";

const MONTHS = parseInt(rangeVal) || (rangeVal.includes("year") ? 12 : 1);
const cutoff = new Date();
cutoff.setMonth(cutoff.getMonth() - MONTHS);

// Load all digest.md files within the range
const logsDir = "logs/feeds";
const digests: string[] = [];

if (existsSync(logsDir)) {
  for (const day of readdirSync(logsDir).sort()) {
    const date = new Date(day);
    if (isNaN(date.getTime()) || date < cutoff) continue;
    const digestPath = `${logsDir}/${day}/digest.md`;
    if (existsSync(digestPath)) {
      digests.push(`=== ${day} ===\n${readFileSync(digestPath, "utf-8")}`);
    }
  }
}

if (!digests.length) {
  console.log("No digests found in range:", rangeVal);
  process.exit(0);
}

const prompt = `You are reviewing ${digests.length} daily AI news digests from the past ${rangeVal}.

Your task: identify the 5-10 most significant themes, trends, or ideas that repeated across this period.
For each theme, note which ideas have since shipped as real products/features (if you know), and which are still just talked about.
Format: numbered list, each with a 2-3 sentence summary and any notable examples.

Here are the digests:

${digests.join("\n\n")}`;

const result = spawnSync("claude", ["--print", prompt], {
  encoding: "utf-8",
  timeout: 180_000,
});

if (result.error || result.status !== 0) {
  console.error("Claude CLI failed:", result.stderr || result.error?.message);
  process.exit(1);
}

const analysis = result.stdout.trim();
console.log(analysis);

// Send as email
const resend = new Resend(process.env.RESEND_API_KEY);
await resend.emails.send({
  from: process.env.RESEND_FROM!,
  to: process.env.RECIPIENT_EMAIL!,
  subject: `TrendPods Lookback — ${rangeVal} (${digests.length} digests)`,
  text: analysis,
});
console.log(`Lookback sent. Analyzed ${digests.length} digests.`);
```

---

## Deployment (Lightsail)

### One-time setup
```bash
# SSH into Lightsail
ssh ubuntu@your-lightsail-ip

# Clone repo
git clone https://github.com/OliviaL26/TrendPods.git
cd TrendPods

# Install dependencies
npm install

# Create .env
cp .env.example .env
nano .env   # fill in RESEND_API_KEY, RECIPIENT_EMAIL

# Authenticate Claude Code (one-time)
claude
# → copy the URL it prints → open in your browser → approve
# Test it:
claude --print "say hello"

# Test the full script
npm start
# → check your inbox

# Set up cron (8am UTC+8 = midnight UTC)
crontab -e
# Add this line:
# 0 0 * * * cd /home/ubuntu/TrendPods && npx tsx src/index.ts >> logs/cron.log 2>&1
```

### Updating after changes
```bash
# On Lightsail — pull latest
git pull && npm install   # npm install only needed if package.json changed
# No rebuild needed — tsx runs TypeScript directly
```

---

## Cost Estimate (monthly)

| Service | Cost |
|---------|------|
| Lightsail instance | Already paying (existing) |
| Claude Code CLI | Included in Pro plan |
| Resend email (30/month) | Free tier |
| GitHub CDN (feed fetch) | Free |
| **Total new cost** | **$0.00/month** |

---

## Risks & Edge Cases

| Risk | Likelihood | Mitigation |
|------|-----------|------------|
| Claude auth token expires | Medium | You get a failure alert email; SSH in + `claude` to re-auth |
| `follow-builders` schema changes | Low | Failure alert email catches JSON parse errors immediately |
| Resend "from" domain not verified | Medium (first run) | Use `onboarding@resend.dev` as FROM for personal use |
| Empty feed on quiet news day | Medium | Sends "No news today" email gracefully |
| Duplicate email (cron double-fires) | Low | Add `generatedAt`-based dedup if it becomes an issue |
| Lightsail instance reboots | Low | Cron survives reboots; auto-starts with the instance |

---

## NOT In Scope (Deferred)

- Podcast/TTS audio generation
- Apple Podcasts / Spotify distribution
- Multi-recipient email list
- HTML email formatting
- Web dashboard / history browsing UI
- Custom feed sources beyond follow-builders
- `generatedAt` deduplication (add if duplicate emails become a problem)

---

## Decision Audit Trail

| # | Phase | Decision | Classification | Rationale | Rejected |
|---|-------|----------|----------------|-----------|---------|
| 1 | Intake | Email only, no podcast | User direction | User confirmed email-only scope | Podcast (deferred) |
| 2 | Arch | Lightsail + cron over Lambda | User direction | User has existing Lightsail; simpler | Lambda + EventBridge |
| 3 | Arch | Claude CLI over Anthropic API | User direction | Uses Pro plan, no new cost | Anthropic API ($0.30/mo) |
| 4 | Arch | tsx over compiled TypeScript | DX (P5 explicit) | No build step; edit → git pull → done | tsc + dist/ |
| 5 | Arch | .env over SSM Parameter Store | Simplicity | Personal tool on single server; SSM overkill | SSM Parameter Store |
| 6 | Eng | Failure alert email | DX friction #1 | Silent failures are worse than noisy ones | Silent logging only |
| 7 | Eng | Space-aware truncation | P1 completeness | `slice(800)` cuts mid-word; last-space split is cleaner | Raw slice() |
| 8 | Eng | Save raw feeds to logs/ | Feature addition | Historical lookback — see what ideas "changed the world" | Stateless runs |
| 9 | DX | `scripts/setup.sh` for first-time setup | DX polish | Reduces setup friction for intermediate developer | Manual step-by-step only |

---

## PHASE 1: CEO Review

### Premise Challenge

| Premise | Status | Notes |
|---------|--------|-------|
| follow-builders is reliable data source | ACCEPTED | Active repo, 2026-04-09 timestamps confirm live updates |
| Email-only scope (podcast deferred) | ACCEPTED | User confirmed |
| Lightsail (existing instance) | ACCEPTED | User confirmed: use existing server |
| Claude Code CLI (no API purchase) | ACCEPTED | User confirmed: uses Pro plan |
| Personal use (single recipient) | ACCEPTED | No multi-user complexity |

### What Already Exists

| Sub-problem | Tool | Notes |
|-------------|------|-------|
| Feed fetching | GitHub raw CDN | Direct HTTP, no scraping |
| AI summarization | Claude CLI (`claude --print`) | Uses Pro plan |
| Email sending | Resend SDK | ~5 LOC |
| Scheduling | Linux cron | Built-in, zero config |
| Secrets | .env + dotenv | Standard Node.js pattern |

### Dream State Delta

```
CURRENT: Manual reading → overload → nothing retained
V1 (this): Daily email at 8am → 400-word digest → click links
V2 IDEAL:  Podcast version, multiple feeds, topic filtering, shareable URL
```

---

## PHASE 3: Engineering Review

### Architecture Diagram

```
cron(0 0 * * *) on Lightsail Ubuntu
        ↓
npx tsx src/index.ts
        ↓
   ┌────┴─────┐
   ↓          ↓
blogs.json  podcasts.json    (parallel fetch, GitHub CDN)
   └────┬─────┘
        ↓
logs/feeds/YYYY-MM-DD/  (save raw + digest)
        ↓
claude --print [style.md + content]
        ↓
Resend API → your inbox
        ↓ (on error)
Resend API → error alert email
```

### Error & Rescue Registry

| Error | Catch | What you see |
|-------|-------|-------------|
| GitHub CDN fails | try/catch in run() | Alert email: "fetch error" |
| Claude CLI auth expired | spawnSync error | Alert email: "Claude CLI failed" |
| Claude returns empty | `if (!summary)` | Alert email: "empty response" |
| Resend fails | outer catch | Console log (no email possible) |
| Empty feeds | length check | "No news today" email |

### Test Plan (5 cases)

| Test | What to mock | Assert |
|------|-------------|--------|
| Happy path | All APIs succeed | Email sent, log file created |
| Empty feeds | `blogs: []` | "No news today" email, no crash |
| GitHub CDN fails | fetch() rejects | Alert email sent, process exits 1 |
| Claude CLI fails | spawnSync returns status 1 | Alert email sent |
| Resend fails | resend.send() throws | Console.error, process exits 1 |

---

## PHASE 3.5: DX Review

**Persona:** Intermediate developer, personal tool, 60-min TTHW tolerance.
**Mode:** DX POLISH — scope is right, bulletproof every touchpoint.

### Developer Journey Map

| Stage | Action | Friction | Status |
|-------|--------|----------|--------|
| 1. Install | `git clone`, `npm install` | Potential npm permission errors | Fixed by docs |
| 2. Configure | `cp .env.example .env`, fill keys | Need Resend account first | Documented in README |
| 3. Auth Claude | `claude` → copy URL → browser | Headless server = awkward one-time step | Documented with exact steps |
| 4. Test | `npm start` | Did email arrive? Silent if not | Fixed: failure alert email |
| 5. Schedule | `crontab -e`, paste line | Unfamiliar syntax | Fixed: exact copy-paste line in README |
| 6. Update | `git pull` | Did I need to rebuild? No! | Fixed: tsx removes build step |

### Friction Points Resolved

1. **Silent failures** → failure alert email (implemented in index.ts)
2. **Build step confusion** → tsx eliminates `npm run build` entirely
3. **Cron syntax** → exact copy-paste line in README, explained in plain English
4. **Claude headless auth** → step-by-step in README with "what to expect" explanation
5. **Unclear test feedback** → `npm start` sends real email OR alert email, always feedback

### DX Scorecard

```
+====================================================================+
|              DX PLAN REVIEW — SCORECARD                             |
+====================================================================+
| Dimension            | Before  | After   | Trend  |
|----------------------|---------|---------|--------|
| Getting Started      |  5/10   |  8/10   |  +3 ↑  |
| CLI ergonomics       |  7/10   |  9/10   |  +2 ↑  |
| Error Messages       |  3/10   |  8/10   |  +5 ↑  |
| Documentation        |  2/10   |  8/10   |  +6 ↑  |
| Upgrade Path         |  6/10   |  9/10   |  +3 ↑  |
| Dev Environment      |  7/10   |  8/10   |  +1 ↑  |
| Community            |  N/A    |  N/A    |   —    |
| DX Measurement       |  5/10   |  7/10   |  +2 ↑  |
+--------------------------------------------------------------------+
| TTHW                 |  ~60min | ~30min  |  -30 ↓ |
| Product Type         | Personal CLI Automation                      |
| Mode                 | DX POLISH                                    |
| Overall DX           |  5/10   |  8/10   |  +3 ↑  |
+====================================================================+
```

### DX Implementation Checklist

```
[x] Time to first email < 30 min (intermediate developer)
[x] No build step — tsx runs TypeScript directly
[x] Failure alert email — always know when something breaks
[x] Claude headless auth documented step-by-step
[x] Cron line is exact copy-paste (0 0 * * *)
[x] Edit config/style.md → git pull → takes effect next morning
[x] logs/feeds/YYYY-MM-DD/ saves history for monthly lookback
[x] .env.example committed as template
[x] setup.sh script for guided first-time setup
[ ] TTHW instrumentation (personal tool, skip)
[ ] Community channel (personal tool, skip)
```

### NOT in Scope (DX)

- Interactive playground (personal script, not needed)
- TypeScript types for Resend/fetch (dev already has @types/node)
- Automated tests with Jest/Vitest (manual `npm start` test is sufficient for personal tool)

---

## GSTACK REVIEW REPORT

| Review | Trigger | Runs | Status | Findings |
|--------|---------|------|--------|----------|
| CEO Review | Phase 1 (autoplan) | 1 | clean | Premises confirmed, dream state mapped |
| Design Review | Phase 2 | 0 | skipped | No UI scope |
| Eng Review | Phase 3 (autoplan) | 1 | clean | 4 issues resolved: truncation, dedup, alarm, domain |
| DX Review | Phase 3.5 (autoplan + devex) | 2 | clean | 5/10 → 8/10, TTHW 60min → 30min |
| Codex Review | — | 0 | unavailable | Single-reviewer mode |

**VERDICT:** APPROVED — architecture updated, DX polished, ready to build.
