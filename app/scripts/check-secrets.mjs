// Fails the build if a file in the repo looks like it holds a real secret. The repo is public, so keys, tokens,
// private keys and live Odoo addresses must never be committed (keep them in GitHub secrets).
//
//   node app/scripts/check-secrets.mjs
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const files = execFileSync('git', ['ls-files'], { encoding: 'utf8' })
  .split('\n')
  .filter(Boolean)
  .filter((f) => !/package-lock\.json$|\.(png|jpe?g|gif|webp|ttf|otf|ico|pdf|keystore|jks)$/i.test(f) && f !== 'app/scripts/check-secrets.mjs');

const PATTERNS = [
  ['a private key block', /-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----/],
  ['a Google API key', /AIza[0-9A-Za-z_-]{35}/],
  ['a GitHub token', /\bgh[pousr]_[A-Za-z0-9]{30,}\b|github_pat_[A-Za-z0-9_]{40,}/],
  ['an Anthropic key', /sk-ant-[A-Za-z0-9_-]{20,}/],
  ['a key or token assigned a long hex or base64 value', /(?:api[_-]?key|secret|token|passw(?:or)?d)["']?\s*[:=]\s*["'][A-Za-z0-9+/_-]{32,}["']/i],
];

let bad = 0;
for (const f of files) {
  let text;
  try {
    text = readFileSync(f, 'utf8');
  } catch {
    continue;
  }
  text.split('\n').forEach((line, i) => {
    for (const [what, re] of PATTERNS) {
      if (re.test(line)) {
        console.error(`::error file=${f},line=${i + 1}::This looks like ${what}. Remove it and keep it in a GitHub secret.`);
        bad++;
      }
    }
  });
}
if (bad) process.exit(1);
console.log(`No secrets found in ${files.length} files.`);
