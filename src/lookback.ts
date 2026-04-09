import { readdirSync, readFileSync, existsSync } from "fs";
import { spawnSync } from "child_process";
import { Resend } from "resend";
import "dotenv/config";

// Parse --range flag: "1month", "3months", "6months", "1year"
const rangeArg = process.argv.find((a) => a.startsWith("--range=") || a === "--range");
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
async function sendLookback() {
  const resend = new Resend(process.env.RESEND_API_KEY);
  await resend.emails.send({
    from: process.env.RESEND_FROM!,
    to: process.env.RECIPIENT_EMAIL!,
    subject: `TrendPods Lookback — ${rangeVal} (${digests.length} digests)`,
    text: analysis,
  });
  console.log(`Lookback sent. Analyzed ${digests.length} digests.`);
}

sendLookback().catch((err) => {
  console.error("Failed to send lookback email:", err.message);
  process.exit(1);
});
