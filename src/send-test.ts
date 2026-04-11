import { readFileSync, existsSync } from "fs";
import { basename } from "path";
import { Resend } from "resend";
import "dotenv/config";

// Usage: npx tsx src/send-test.ts "<path-to-markdown-file>"
const filePath = process.argv[2];
if (!filePath) {
  console.error('Usage: npx tsx src/send-test.ts "<path-to-markdown-file>"');
  process.exit(1);
}

if (!existsSync(filePath)) {
  console.error(`File not found: ${filePath}`);
  process.exit(1);
}

const content = readFileSync(filePath, "utf-8");
const subject = basename(filePath, ".md");

console.log("=== Send Test ===");
console.log("File:       ", filePath);
console.log("Size:       ", content.length, "chars");
console.log("Subject:    ", subject);
console.log("From:       ", process.env.RESEND_FROM);
console.log("To:         ", process.env.RECIPIENT_EMAIL);
console.log("API key:    ", process.env.RESEND_API_KEY?.slice(0, 8) + "...");
console.log("");

async function main() {
  if (!process.env.RESEND_API_KEY) throw new Error("RESEND_API_KEY missing in .env");
  if (!process.env.RECIPIENT_EMAIL) throw new Error("RECIPIENT_EMAIL missing in .env");
  if (!process.env.RESEND_FROM) throw new Error("RESEND_FROM missing in .env");

  const resend = new Resend(process.env.RESEND_API_KEY);
  const { data, error } = await resend.emails.send({
    from: process.env.RESEND_FROM,
    to: process.env.RECIPIENT_EMAIL,
    subject,
    text: content,
  });

  if (error) {
    console.error("RESEND ERROR:");
    console.error(JSON.stringify(error, null, 2));
    process.exit(1);
  }

  console.log("SUCCESS. Email ID:", data?.id);
  console.log("Check inbox + spam folder.");
  console.log("Dashboard: https://resend.com/emails");
}

main().catch((err) => {
  console.error("Failed:", err.message);
  process.exit(1);
});
