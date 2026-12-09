// Runs the Johnsons app as a web build in a headless browser against a TEST Odoo,
// signs in, and takes a screenshot of every screen (all six roles, every route).
// Read-only: it never writes to Odoo. Never prints or stores the API key.
// See README.md in this folder.
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const appDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const require = createRequire(path.join(appDir, 'package.json'));
const outDir = path.join(appDir, 'web-review-out');
const distDir = path.join(outDir, 'dist');
const PORT = Number(process.env.WEB_REVIEW_PORT || 8099);
const { ODOO_TEST_URL, ODOO_TEST_API_KEY, ODOO_TEST_LOGIN } = process.env;
const DB = process.env.ODOO_TEST_DB || 'test';

function need(cond, msg) { if (!cond) { console.error(msg); process.exit(2); } }
need(ODOO_TEST_URL && ODOO_TEST_API_KEY && ODOO_TEST_LOGIN, 'Set ODOO_TEST_URL, ODOO_TEST_API_KEY and ODOO_TEST_LOGIN (the key owner\'s Odoo login). Optional: ODOO_TEST_DB (default "test").');
need(/^https:\/\//.test(ODOO_TEST_URL), 'ODOO_TEST_URL must start with https://');
for (const m of ['react-native-web', '@expo/metro-runtime', 'playwright']) {
  try { require.resolve(m); } catch { need(false, `Missing ${m}. Run once: cd app && npm install --no-save --legacy-peer-deps react-native-web@~0.21 @expo/metro-runtime playwright`); }
}
const { chromium } = require('playwright');
const target = new URL(ODOO_TEST_URL);

// Read-only look-ups so dynamic screens (a quote, an invoice, a part) have real ids.
function odoo(model, method, body) {
  return new Promise((resolve) => {
    const req = https.request({ host: target.hostname, path: `/json/2/${model}/${method}`, method: 'POST', headers: { 'Content-Type': 'application/json', 'User-Agent': 'curl/8.5.0', Authorization: `bearer ${ODOO_TEST_API_KEY}`, 'X-Odoo-Database': DB } }, (r) => {
      let d = ''; r.on('data', (c) => (d += c)); r.on('end', () => { try { resolve(JSON.parse(d)); } catch { resolve([]); } });
    });
    req.on('error', () => resolve([])); req.end(JSON.stringify(body));
  });
}

// 1. Build the web export (skipped with WEB_REVIEW_SKIP_BUILD=1 if dist exists).
if (!(process.env.WEB_REVIEW_SKIP_BUILD && fs.existsSync(distDir))) {
  console.log('Building the web export (a few minutes the first time)...');
  execFileSync('npx', ['expo', 'export', '--platform', 'web', '--output-dir', distDir], { cwd: appDir, stdio: 'inherit', env: { ...process.env, WEB_STUB: '1', ODOO_TEST_API_KEY: '' } });
}

// 2. Tiny server: the built app, plus a same-origin proxy to Odoo (the browser would
// otherwise be stopped by CORS, and Cloudflare wants a curl-style User-Agent).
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

const first = async (model, domain, fields = ['id']) => (await odoo(model, 'search_read', { domain, fields, limit: 1 }))[0]?.id;
const ids = {
  quote: await first('sale.order', []), invoice: await first('account.move', [['move_type', '=', 'out_invoice']]),
  part: await first('product.product', []), customer: await first('res.partner', [['customer_rank', '>', 0]]),
};

const ROUTES = ['/settings', '/profile', '/accounts', '/management', '/business', '/setup', '/new-job', '/schedule', '/dispatch', '/overview', '/office', '/purchasing', '/stock', '/warehouse', '/request-parts', '/price-book', '/team', '/stats', '/scorecard', '/time-log', '/roles', '/odoo-waiting', '/odoo-older-jobs', '/follow-ups', '/checklists', '/backup', '/developer', '/door-weight', '/sales-area', '/invoices', '/ticket-add', '/odoo-list/quotes', '/odoo-list/invoices',
  ...(ids.quote ? [`/odoo-record/quotations/${ids.quote}`] : []), ...(ids.invoice ? [`/odoo-record/invoices/${ids.invoice}`] : []), ...(ids.part ? [`/product/${ids.part}`] : [])];
const ROLES = { Owner: ['Home'], Tech: ['Jobs', 'Tools', 'Home'], Dispatch: ['Jobs', 'Needs you', 'Week', 'More'], Office: ['Office', 'Customers', 'More'], Sales: ['Quotes', 'Invoices', 'Customers', 'More'], Warehouse: ['Jobs', 'Tools'] };
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

fs.mkdirSync(path.join(outDir, 'shots'), { recursive: true });
const browser = await chromium.launch(process.env.WEB_REVIEW_CHROMIUM ? { executablePath: process.env.WEB_REVIEW_CHROMIUM } : {});
const page = await (await browser.newContext({ viewport: { width: 390, height: 1200 }, deviceScaleFactor: 1 })).newPage();
const report = []; let errs = [];
page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text().slice(0, 160)); });
page.on('pageerror', (e) => errs.push('PAGE ERROR ' + e.message.slice(0, 160)));
const snap = async (name) => {
  await page.screenshot({ path: path.join(outDir, 'shots', `${name}.png`) });
  report.push({ screen: name, text: (await page.innerText('body')).slice(0, 600), consoleErrors: errs }); errs = [];
};
// The app keeps its sign-in in memory on the web, so move between screens without reloading.
const go = async (to, ms = 3500) => { await page.evaluate((x) => { window.history.pushState({}, '', x); window.dispatchEvent(new PopStateEvent('popstate')); }, to); await page.waitForTimeout(ms); };

await page.goto(`http://localhost:${PORT}/`); await page.waitForTimeout(5000);
const inputs = page.locator('input');
await inputs.nth(0).fill(`http://localhost:${PORT}`); await inputs.nth(1).fill(DB); await inputs.nth(2).fill(ODOO_TEST_LOGIN); await inputs.nth(3).fill(ODOO_TEST_API_KEY);
await page.getByText('Sign in to Odoo').click(); await page.waitForTimeout(8000);
await snap('00-setup-after-sign-in');
await page.getByTestId('first-run-continue').click(); await page.waitForTimeout(4000);

for (const r of ROUTES) { await go(r, 4500); await snap('route' + r.replace(/[^a-z0-9]+/gi, '-')); }
for (const [role, tabs] of Object.entries(ROLES)) {
  await go('/roles', 2500);
  await page.getByText(new RegExp(`^(.{0,3} )?${role}$`)).first().click(); await page.waitForTimeout(4000); await snap(`role-${slug(role)}-home`);
  for (const t of tabs) {
    try { await page.getByText(t, { exact: true }).last().click({ timeout: 5000 }); await page.waitForTimeout(3500); await snap(`role-${slug(role)}-${slug(t)}`); }
    catch { report.push({ screen: `role-${slug(role)}-${slug(t)}`, text: 'COULD NOT TAP', consoleErrors: [] }); }
  }
}
fs.writeFileSync(path.join(outDir, 'report.json'), JSON.stringify(report, null, 1));
await browser.close(); server.close();
console.log(`Done: ${report.length} screens. Screenshots in ${path.relative(process.cwd(), path.join(outDir, 'shots'))}, text and console errors in web-review-out/report.json`);
