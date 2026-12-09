// Signs in as each ZZTEST user on a TEST Odoo (credentials from a JSON file outside the repo,
// path in ZZ_CREDS: { role: { login, password|key } }) and records, per role: the tabs it
// shows, each route's text and console errors. Read-only. Never prints secrets.
// Needs the same one-time setup and build as run.mjs (reuses web-review-out/dist).
import { createRequire } from 'node:module';
import fs from 'node:fs'; import http from 'node:http'; import https from 'node:https'; import path from 'node:path';
import { fileURLToPath } from 'node:url';
const appDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const require = createRequire(path.join(appDir, 'package.json'));
const outDir = path.join(appDir, 'web-review-out'); const distDir = path.join(outDir, 'dist');
const PORT = Number(process.env.WEB_REVIEW_PORT || 8098); const DB = process.env.ODOO_TEST_DB || 'test';
const target = new URL(process.env.ODOO_TEST_URL); const creds = JSON.parse(fs.readFileSync(process.env.ZZ_CREDS, 'utf8'));
const { chromium } = require('playwright');
const types = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.png': 'image/png', '.ico': 'image/x-icon', '.ttf': 'font/ttf', '.json': 'application/json' };
const server = http.createServer((req, res) => {
  if (/^\/(json|jsonrpc|web|xmlrpc|mail)(\/|$)/.test(req.url)) {
    const h = { ...req.headers, host: target.host, 'user-agent': 'curl/8.5.0' }; delete h.origin; delete h.referer;
    const p = https.request({ host: target.hostname, path: req.url, method: req.method, headers: h }, (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
    p.on('error', (e) => { res.writeHead(502); res.end(String(e)); }); req.pipe(p); return;
  }
  let f = path.join(distDir, decodeURIComponent(req.url.split('?')[0]));
  if (!f.startsWith(distDir) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) f = path.join(distDir, 'index.html');
  res.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(res);
}).listen(PORT);
const ROUTES = (process.env.ZZ_ROUTES || '/settings,/profile,/management,/business,/setup,/new-job,/schedule,/dispatch,/overview,/office,/purchasing,/stock,/warehouse,/request-parts,/price-book,/team,/stats,/scorecard,/time-log,/roles,/follow-ups,/checklists,/backup,/developer,/sales-area,/invoices,/odoo-list/quotes,/odoo-list/invoices').split(',');
const only = (process.env.ZZ_ONLY || '').split(',').filter(Boolean);
fs.mkdirSync(path.join(outDir, 'zz'), { recursive: true });
const browser = await chromium.launch(process.env.WEB_REVIEW_CHROMIUM ? { executablePath: process.env.WEB_REVIEW_CHROMIUM } : {});
const all = {};
for (const [role, c] of Object.entries(creds)) {
  if (only.length && !only.includes(role)) continue;
  const page = await (await browser.newContext({ viewport: { width: 390, height: 1200 } })).newPage();
  let errs = []; const rep = { routes: {} };
  page.on('console', (m) => { if (m.type() === 'error' || process.env.ZZ_ALL) errs.push(m.text().slice(0, 200)); });
  page.on('pageerror', (e) => errs.push('PAGE ERROR ' + e.message.slice(0, 200)));
  const snap = async (name) => { await page.screenshot({ path: path.join(outDir, 'zz', `${role}-${name}.png`) }); const t = (await page.innerText('body')).replace(/\s+/g, ' ').slice(0, 500); const r = { text: t, errors: errs }; errs = []; return r; };
  const go = async (to, ms = 3500) => { await page.evaluate((x) => { window.history.pushState({}, '', x); window.dispatchEvent(new PopStateEvent('popstate')); }, to); await page.waitForTimeout(ms); };
  await page.goto(`http://localhost:${PORT}/`); await page.waitForTimeout(5000);
  const inputs = page.locator('input');
  await inputs.nth(0).fill(`http://localhost:${PORT}`); await inputs.nth(1).fill(DB); await inputs.nth(2).fill(c.login); await inputs.nth(3).fill(c.key || c.password);
  await page.getByText('Sign in to Odoo').click(); await page.waitForTimeout(9000);
  rep.signin = await snap('00-signin');
  try { await page.getByTestId('first-run-continue').click({ timeout: 4000 }); await page.waitForTimeout(4000); } catch {}
  rep.home = await snap('01-home');
  rep.url0 = page.url(); rep.tabs = await page.locator('[role=tab]').allInnerTexts().catch(() => []);
  for (const r of ROUTES) { await go(r, Number(process.env.ZZ_WAIT || 3500)); rep.routes[r] = await snap('r' + r.replace(/[^a-z0-9]+/gi, '-')); rep.routes[r].url = page.url(); }
  all[role] = rep; console.log(role, 'done', rep.tabs.join('|'));
  await page.close();
}
fs.writeFileSync(path.join(outDir, 'zz', 'report.json'), JSON.stringify(all, null, 1));
await browser.close(); server.close();
