import { readFileSync, mkdirSync, writeFileSync } from "fs";
import { spawnSync } from "child_process";
import { Resend } from "resend";
import { marked } from "marked";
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
  const blogs: any = await blogsRes.json();
  const podcasts: any = await podcastsRes.json();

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
    ...(blogs.blogs ?? []).map((b: any) =>
      `[BLOG] ${b.name}: ${b.title}\nURL: ${b.url}\n${truncate(b.content, 800)}`
    ),
    ...(podcasts.podcasts ?? []).slice(0, 3).map((p: any) =>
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
  const html = await marked(text);
  const { data, error } = await resend.emails.send({
    from: process.env.RESEND_FROM!,
    to: process.env.RECIPIENT_EMAIL!,
    subject,
    text, // plain-text fallback for clients that don't render HTML
    html, // rendered markdown
  });
  if (error) {
    throw new Error(`Resend failed: ${error.message}`);
  }
  console.log("Email sent:", data?.id);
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
