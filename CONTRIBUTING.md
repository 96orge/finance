# Contributing to Steady

Thanks for helping out. Steady is a personal finance tracker that runs entirely in the browser: plain HTML, CSS and JavaScript, with no framework and no build step. Everything a user enters stays in their own browser's `localStorage`.

## Ground rules

- **Nothing leaves the device unless the user switches it on.** Online features (the assistant, statement import, the AI monthly review, live prices, cloud backup, reminders) live in `online.js` and the `online-*.js` feature files, are opt-in, and say in the UI exactly what they send and where. Don't add analytics, trackers or error reporting. Keys and tokens belong in the `steady_connections` storage entry, never in `state`, so they stay out of exports, backups and prompts. Third-party files live in [`vendor/`](vendor/README.md) rather than on CDNs. With nothing set up, the tests fail if a page requests anything from another server; tests for online features mock every service (`tests/online.spec.js`).
- **Keep it build-free.** The site has to keep working as plain files served by GitHub Pages. npm is only used for the local server and the tests; the app itself must never depend on it.
- **Don't rename the storage key.** Saved data lives under `96orge_budget_state` (a legacy name). Renaming it would wipe every existing user's data. When you add something new to `state`, give it a default in `migrateState()` in `app.js` so older saved data upgrades cleanly.
- **Check phone widths.** Most people use Steady on a phone. Try your change at about 360–412px wide; your browser's device mode is fine for this.

## Running it locally

You'll need [Node.js](https://nodejs.org) (the LTS version).

```bash
npm install
npm start        # http://127.0.0.1:4173
```

Any static server works too (for example `python -m http.server`). Opening `index.html` straight from disk mostly works, but the service worker won't run.

## Tests

The tests use [Playwright](https://playwright.dev) and run the app in a real Chromium browser, at both phone and desktop sizes.

```bash
npx playwright install chromium   # first time only
npm test                          # run everything
npm run test:ui                   # interactive mode, handy for debugging
PORT=4180 npm test                # use another port, e.g. to test two checkouts at once
```

| File | What it checks |
|---|---|
| `tests/navigation.spec.js` | Every section opens without script errors or requests to other servers: with data, on first visit, and after "Clear All Data" |
| `tests/layout.spec.js` | Nothing spills past the right edge on 360px and 412px screens |
| `tests/money.spec.js` | Net worth, transfers between accounts, and USD→₦ conversion |
| `tests/pwa.spec.js` | The manifest, the icons, and working offline, fonts and charts included |
| `tests/online.spec.js` | Live ₦/$ rate, smart add, the money Q&A, encrypted backup and restore, and keys staying out of saved data. All services are mocked |
| `tests/statements.spec.js` | Bank statement import: CSV and PDF parsing, balance checks, duplicates and transfers, refused files, and nothing saved before Import. Claude is mocked |
| `tests/review.spec.js` | The AI monthly review: streaming, saving with the month's review, rewriting, staleness, and refusals and errors saving nothing. Claude is mocked |
| `tests/reminders.spec.js` | Reminder notifications: the schedule, the settings, and the service worker showing, holding back and tidying notifications. Runs on Chromium's new headless mode, which supports notifications |

Tests load their data straight into `localStorage` (see `tests/helpers.js`; mocks for the online services are in `tests/mocks.js`) and freeze the clock at 15 September 2026, so monthly totals don't change from day to day. If you fix a bug, a test that would have caught it is very welcome.

### Trying the Claude features for real

The tests mock Claude, so they can't tell you whether the real replies still fit. After changing a prompt, a schema or the model, run:

```bash
ANTHROPIC_API_KEY=sk-ant-... npm run try:claude                 # macOS, Linux, Git Bash
$env:ANTHROPIC_API_KEY="sk-ant-..."; npm run try:claude          # Windows PowerShell
```

It opens Steady in a headless browser with your key and tries a CSV statement import, a PDF statement import and the AI monthly review, then checks the results (row counts, exact amounts, balances, categories, a full write-up). It spends a little API credit, talks only to `api.anthropic.com`, never prints or saves your key, and writes a report with screenshots to `try-real-claude/` (git-ignored). `STEADY_MODEL=<model id>` tries another model. It's never run by `npm test` or CI.

## Where things live

| File | Contents |
|---|---|
| `index.html` | All the markup, including every page ("view") and modal |
| `app.js` | All the logic. `switchToTab()` shows a page; most pages have a `render…View()` function |
| `online.js` | The opt-in online features: live prices, the Claude assistant, encrypted cloud backup & sync. Ends with `window.steadyOnline`, the helpers the feature files below share |
| `online-statements.js` | Bank statement import (PDF or CSV) in Smart add |
| `online-review.js` | Claude's write-up in the Monthly Review |
| `online-reminders.js` | Reminder notifications: works out the schedule and stores it in IndexedDB for `sw.js`, which shows the notifications |
| `style.css` | All the styles. Design tokens (CSS custom properties) at the top; the light and dark themes override them |
| `sw.js` | The service worker. The app's own code is network-first; vendor files and icons are served from the cache and refreshed in the background. If you add a file the app needs offline, add it to `SHELL_ASSETS` |
| `manifest.webmanifest`, `icons/` | What phones use when the app is installed to the home screen |
| `vendor/` | Third-party files (Chart.js, Font Awesome, the Poppins and Source Sans 3 fonts) with their licences. See [`vendor/README.md`](vendor/README.md) for sources and how to upgrade |

To add a new page, you'll touch the desktop sidebar, the mobile side drawer and the "More" list in `index.html`, add a `<div id="view-…" class="app-view">`, and add it to `TAB_TITLES` and `switchToTab()` in `app.js`.

## Sending a change

1. Fork the repository and create a branch.
2. Make your change and run `npm test`.
3. Open a pull request saying what changed and why. Screenshots help for anything visual.

The tests run automatically on every pull request and have to pass before it can be merged. Merging to `main` publishes the site to GitHub Pages straight away.

By contributing, you agree that your work is released under the [MIT License](LICENSE).
