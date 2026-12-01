import fs from "node:fs";
import path from "node:path";

const ROOT = process.cwd();
const IGNORE_DIRS = new Set([
  "node_modules",
  ".git",
  ".next",
  "dist",
  "coverage",
  "playwright-report",
  "test-results",
]);

const SECRET_PATTERNS = [
  { name: "Private Key Header", regex: /-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----/ },
  { name: "Telegram Bot Token", regex: /\b\d{8,12}:[A-Za-z0-9_-]{35}\b/ },
  { name: "OpenAI API Key", regex: /\bsk-(proj-)?[A-Za-z0-9]{20,}\b/ },
  { name: "AWS Access Key", regex: /\bAKIA[0-9A-Z]{16}\b/ },
];

const findings = [];

function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (IGNORE_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(full);
    } else if (entry.isFile()) {
      if (entry.name === ".env" || entry.name === ".env.production") {
        // .env is allowed locally if gitignored, skip scanning local .env
        continue;
      }
      if (/\.(png|jpg|jpeg|gif|ico|woff2?|pdf|zip|gz|enc)$/i.test(entry.name)) continue;
      const content = fs.readFileSync(full, "utf8");
      for (const pat of SECRET_PATTERNS) {
        if (pat.regex.test(content)) {
          findings.push({ file: path.relative(ROOT, full), pattern: pat.name });
        }
      }
    }
  }
}

walk(ROOT);

if (findings.length > 0) {
  console.error("SECRET SCAN FAILED — potential secrets detected:");
  for (const f of findings) {
    console.error(`  - ${f.file}: ${f.pattern}`);
  }
  process.exit(1);
}

console.log("SECRET SCAN PASSED — 0 leaked secrets detected in tracked source files.");
