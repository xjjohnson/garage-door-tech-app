# Web screen review

Runs the app as a web build in a headless browser against a **test** Odoo and screenshots every screen for every role (phone size, 390 px wide). Use it to eyeball layout, wording and empty states without a phone. It only reads from Odoo.

Phone-only things do not work on the web: app lock, camera, photo picker, push, maps (the map shows "WebView does not support this platform"), signature drawing, and the local database (the web run has none, so it behaves like a phone that has not synced yet).

## One-time setup (nothing is saved to package.json)
```
cd app
npm ci
npm install --no-save --legacy-peer-deps react-native-web@~0.21 @expo/metro-runtime playwright
npx playwright install chromium   # only if no Chromium is installed yet
```

Afterwards run `npm ci` again before running the Jest tests: the extra install changes node_modules and jest-expo then refuses to start.

## Run
```
export ODOO_TEST_URL=https://your-test-odoo.example.com
export ODOO_TEST_API_KEY=...        # from Odoo: My Preferences > Account Security
export ODOO_TEST_LOGIN=you@example.com
export ODOO_TEST_DB=test            # optional, default "test"
node scripts/web-review/run.mjs
```
Output goes to `app/web-review-out/` (ignored by git): `shots/*.png`, `report.json` (page text and browser console errors per screen) and `dist/` (the build; set `WEB_REVIEW_SKIP_BUILD=1` to reuse it).

## Safety
- Test database only. Never point it at live data.
- The key is read from the environment, typed into the page in memory, and never printed or written to a file. Do not paste it into issues or PRs.
- How it works: `metro.config.js` swaps `expo-sqlite` for an empty stub when `WEB_STUB` is set, and the script serves the build plus a same-origin proxy to Odoo so the browser is not stopped by CORS.
