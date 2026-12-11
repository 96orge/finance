// Tries Steady's Claude features against the real Claude API, the way a person would use them:
// a CSV statement import, a PDF statement import and the AI monthly review.
//
//   ANTHROPIC_API_KEY=sk-ant-... npm run try:claude
//
// The test suite mocks Claude on purpose, so this is the only thing that checks the real replies.
// It is never run by `npm test` or CI. It spends a little API credit on your key (a handful of
// requests) and only ever talks to api.anthropic.com. Your key stays in this process and the
// headless browser it starts: it isn't printed, saved or written to the report.
//
// Optional: STEADY_MODEL=<model id> to try another model (default: the app's default),
// PORT=<port> for the local server (default 4191).
// Results, with screenshots, go to try-real-claude/ (git-ignored).

import { spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { chromium, expect } from '@playwright/test';
import { FIXED_NOW, RICH_STATE } from '../tests/helpers.js';

const KEY = process.env.ANTHROPIC_API_KEY || '';
if (!/^sk-ant-/.test(KEY)) {
    console.error('Set ANTHROPIC_API_KEY to your Anthropic API key first, e.g.\n  ANTHROPIC_API_KEY=sk-ant-... npm run try:claude');
    process.exit(2);
}
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const OUT = fileURLToPath(new URL('../try-real-claude/', import.meta.url));
const PORT = Number(process.env.PORT) || 4191;
const BASE = `http://127.0.0.1:${PORT}`;
const SLOW = 180_000; // a real PDF read or write-up can take a minute or two

// Same statement as the tests use: preamble, debit/credit/balance columns, day-first dates.
const CSV = [
    'Guaranty Trust Bank Plc',
    'Customer Statement',
    'Period,01/09/2026 - 14/09/2026',
    '',
    'Trans. Date,Value Date,Narration,Reference,Debits,Credits,Balance',
    '01-Sep-2026,01-Sep-2026,Opening Balance,,,,"100,000.00"',
    '02/09/2026,02/09/2026,SALARY SEP 2026 CMD LTD,REF001,,"250,000.00","350,000.00"',
    '03/09/2026,03/09/2026,POS PURCHASE SHOPRITE LEKKI,REF002,"12,345.67",,"337,654.33"',
    '06/09/2026,06/09/2026,NETFLIX.COM SUBSCRIPTION,REF003,"4,400.00",,"333,254.33"',
    '08/09/2026,08/09/2026,AIRTIME MTN 08031234567,REF004,"2,000.00",,"331,254.33"',
    '10/09/2026,10/09/2026,SMS ALERT CHARGES,REF005,52.50,,"331,201.83"',
    '13/09/2026,13/09/2026,TRANSFER TO OWN ACCOUNT PALMPAY,REF006,"20,000.00",,"311,201.83"',
    '14/09/2026,14/09/2026,"TRF FROM CHIDI, ""RENT SHARE""",REF007,,"50,000.00","361,201.83"',
    ',,Closing Balance,,,,"361,201.83"',
].join('\r\n');
const CSV_ROWS = 7;

// A small Access-style PDF statement, printed by Chromium. Amounts are what Claude must read back exactly.
const PDF_ROWS = [
    ['2026-09-02', 'NIP TRF FROM EMEKA OKAFOR', 'income', 75000],
    ['2026-09-04', 'POS SPAR LEKKI', 'expense', 18250.4],
    ['2026-09-05', 'BOLT NG RIDE', 'expense', 3200],
    ['2026-09-07', 'DSTV SUBSCRIPTION', 'expense', 14700],
    ['2026-09-09', 'IKEDC PREPAID TOKEN', 'expense', 10000],
    ['2026-09-11', 'STAMP DUTY', 'expense', 50],
];
const PDF_OPENING = 120000;

function pdfHtml() {
    const fmt = (n) => n.toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const dmy = (iso) => `${iso.slice(8, 10)}-${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][+iso.slice(5, 7) - 1]}-${iso.slice(0, 4)}`;
    let bal = PDF_OPENING;
    const rows = PDF_ROWS.map(([d, desc, type, amt]) => {
        bal += type === 'income' ? amt : -amt;
        return `<tr><td>${dmy(d)}</td><td>${desc}</td><td>${type === 'expense' ? fmt(amt) : ''}</td><td>${type === 'income' ? fmt(amt) : ''}</td><td>${fmt(bal)}</td></tr>`;
    }).join('');
    return `<!doctype html><style>body{font:12px Arial;margin:32px}table{border-collapse:collapse;width:100%}td,th{border:1px solid #999;padding:4px 6px;text-align:left}</style>
        <h2>Access Bank Plc</h2><p>Statement of Account<br>Period: 01-Sep-2026 to 14-Sep-2026</p>
        <p>Opening Balance: ${fmt(PDF_OPENING)}<br>Closing Balance: ${fmt(bal)}</p>
        <table><tr><th>Date</th><th>Narration</th><th>Debit</th><th>Credit</th><th>Balance</th></tr>${rows}</table>`;
}

const results = [];
function record(name, ok, details) {
    results.push({ name, ok, details });
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${details ? `\n      ${details.split('\n').join('\n      ')}` : ''}`);
}

async function openApp(browser, state) {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('request', (r) => {
        const host = new URL(r.url()).host;
        if (host !== `127.0.0.1:${PORT}` && host !== 'api.anthropic.com') errors.push(`Unexpected request to ${host}`);
    });
    // Same fixed "today" as the tests, so the sample data's months line up.
    await page.clock.setFixedTime(FIXED_NOW);
    const conn = { fxAuto: false, aiKey: KEY, ...(process.env.STEADY_MODEL ? { aiModel: process.env.STEADY_MODEL } : {}) };
    await page.addInitScript(([s, c]) => {
        if (sessionStorage.getItem('seeded')) return;
        localStorage.setItem('96orge_budget_state', JSON.stringify(s));
        localStorage.setItem('steady_connections', JSON.stringify(c));
        sessionStorage.setItem('seeded', '1');
    }, [state, conn]);
    await page.goto(BASE);
    await expect(page.locator('#page-title')).toHaveText('Dashboard');
    await page.evaluate(() => switchToTab('assistant'));
    return { page, errors, context };
}

/** The review rows as the app holds them, plus the reconciliation line. */
async function readReview(page) {
    return page.evaluate(() => ({
        rows: [...document.querySelectorAll('.st-row')].map((li) => ({
            date: li.querySelector('[data-f="date"]')?.value || li.querySelector('.st-date')?.textContent,
            title: li.querySelector('[data-f="title"]').value,
            category: li.querySelector('[data-f="categoryId"]').selectedOptions[0]?.textContent,
            type: li.querySelector('[data-f="type"]').value,
            amount: Number(li.querySelector('[data-f="amount"]').value),
            flags: li.querySelector('.st-flags').textContent.trim(),
        })),
        recon: document.querySelector('.st-recon')?.textContent.trim() || '',
        status: document.getElementById('statement-status')?.textContent.trim() || '',
    }));
}

/** Wait for the review, or for a warning that it won't come (no key credit, no connection...). */
async function settle(page) {
    await page.locator('.st-row, .statement-status-warn').first().waitFor({ timeout: SLOW });
    if (!(await page.locator('.st-row').count())) throw new Error('No review appeared');
}

const table = (rows) => rows.map((r) => `${r.date}  ${r.type === 'income' ? 'in ' : 'out'}  ${r.amount.toFixed(2).padStart(11)}  ${r.title} [${r.category}]${r.flags ? `  (${r.flags})` : ''}`).join('\n');

async function tryCsv(browser) {
    const { page, errors, context } = await openApp(browser, RICH_STATE);
    try {
        await page.locator('#statement-file').setInputFiles({ name: 'gtbank-statement.csv', mimeType: 'text/csv', buffer: Buffer.from(CSV) });
        await settle(page);
        const r = await readReview(page);
        await page.locator('#statement-review').screenshot({ path: `${OUT}csv-review.png` });
        const problems = [];
        if (r.rows.length !== CSV_ROWS) problems.push(`expected ${CSV_ROWS} rows, got ${r.rows.length}`);
        if (!/Matches the statement's balances/.test(r.recon)) problems.push(`reconciliation: ${r.recon}`);
        const uncategorised = r.rows.filter((x) => /Not categorised/.test(x.flags)).length;
        if (uncategorised) problems.push(`${uncategorised} rows came back without a category`);
        if (!r.rows.some((x) => /transfer between your own accounts/i.test(x.flags))) problems.push('the own-account transfer was not flagged');
        if (errors.length) problems.push(...errors);
        record('CSV statement: Claude names and categorises the rows', !problems.length, [...problems, table(r.rows)].join('\n'));
    } catch (e) {
        await page.screenshot({ path: `${OUT}csv-failed.png` }).catch(() => {});
        record('CSV statement: Claude names and categorises the rows', false, `${e.message.split('\n')[0]}\nStatus: ${(await readReview(page).catch(() => ({}))).status || '(none)'}`);
    } finally {
        await context.close();
    }
}

async function tryPdf(browser) {
    const printer = await browser.newPage();
    await printer.setContent(pdfHtml());
    const pdf = await printer.pdf({ format: 'A4' });
    await printer.close();
    await writeFile(`${OUT}statement.pdf`, pdf);

    const { page, errors, context } = await openApp(browser, { transactions: [], settings: {}, accounts: [] });
    try {
        await page.locator('#statement-file').setInputFiles({ name: 'access-statement.pdf', mimeType: 'application/pdf', buffer: pdf });
        await settle(page);
        const r = await readReview(page);
        await page.locator('#statement-review').screenshot({ path: `${OUT}pdf-review.png` });
        const problems = [];
        const got = r.rows.map((x) => `${x.type} ${x.amount.toFixed(2)}`).sort();
        const want = PDF_ROWS.map(([, , type, amt]) => `${type} ${amt.toFixed(2)}`).sort();
        if (JSON.stringify(got) !== JSON.stringify(want)) problems.push(`amounts read: ${got.join(', ')}\n  expected:   ${want.join(', ')}`);
        if (!/Matches the statement's balances/.test(r.recon)) problems.push(`reconciliation: ${r.recon}`);
        if (errors.length) problems.push(...errors);
        record('PDF statement: Claude reads every row exactly', !problems.length, [...problems, table(r.rows)].join('\n'));
    } catch (e) {
        await page.screenshot({ path: `${OUT}pdf-failed.png` }).catch(() => {});
        record('PDF statement: Claude reads every row exactly', false, `${e.message.split('\n')[0]}\nStatus: ${(await readReview(page).catch(() => ({}))).status || '(none)'}`);
    } finally {
        await context.close();
    }
}

async function tryReview(browser) {
    const { page, errors, context } = await openApp(browser, RICH_STATE);
    const section = page.locator('#review-ai');
    try {
        await page.evaluate(() => switchToTab('dashboard'));
        await page.locator('#btn-open-review').click();
        await expect(page.locator('#review-modal')).toHaveClass(/\bactive\b/);
        await page.getByRole('button', { name: 'Write my review with Claude' }).click();
        await section.locator('.review-ai-foot, .review-ai-notice').first().waitFor({ timeout: SLOW });
        if (!(await section.locator('.review-ai-foot').count())) throw new Error('No write-up appeared');
        const text = (await section.locator('.review-ai-text').innerText()).trim();
        await section.screenshot({ path: `${OUT}monthly-review.png` });
        const headings = await section.locator('.review-ai-heading').allTextContents();
        const problems = [];
        if (text.length < 200) problems.push(`the write-up is only ${text.length} characters`);
        if (headings.length < 2) problems.push(`expected section headings, got: ${headings.join(', ') || 'none'}`);
        if (errors.length) problems.push(...errors);
        record('Monthly review: Claude writes up the month', !problems.length, [...problems, text].join('\n'));
    } catch (e) {
        await page.screenshot({ path: `${OUT}review-failed.png` }).catch(() => {});
        record('Monthly review: Claude writes up the month', false, `${e.message.split('\n')[0]}\n${(await section.innerText().catch(() => '')).trim()}`);
    } finally {
        await context.close();
    }
}

await mkdir(OUT, { recursive: true });
const server = spawn(process.execPath, ['scripts/serve.mjs'], { cwd: ROOT, env: { ...process.env, PORT: String(PORT) }, stdio: 'ignore' });
let browser;
try {
    for (let i = 0; i < 50; i++) {
        if (await fetch(BASE).then((r) => r.ok, () => false)) break;
        await new Promise((r) => setTimeout(r, 100));
    }
    browser = await chromium.launch();
    console.log(`Trying Steady's Claude features against the real API (model: ${process.env.STEADY_MODEL || "the app's default"})...\n`);
    await tryCsv(browser);
    await tryPdf(browser);
    await tryReview(browser);
} finally {
    await browser?.close();
    server.kill();
}

const report = ['# Real Claude check', '', `Run on ${new Date().toISOString()}`, '',
    ...results.flatMap((r) => [`## ${r.ok ? 'PASS' : 'FAIL'}: ${r.name}`, '', '```', r.details || '', '```', ''])].join('\n');
await writeFile(`${OUT}report.md`, report);
const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed} of ${results.length} passed. Report and screenshots: try-real-claude/`);
process.exit(failed ? 1 : 0);
