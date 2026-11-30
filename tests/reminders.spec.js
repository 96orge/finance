import { test, expect } from '@playwright/test';
import { openApp, goToTab, trackPageErrors, RICH_STATE, EMPTY_STATE } from './helpers.js';

// Reminder notifications (online-reminders.js + sw.js). Nothing here goes online:
// reminders are worked out and shown on the device.
//
// The old headless shell always reports Notification.permission as 'denied', so this
// file runs on Chromium's new headless mode, which supports notifications.
test.use({ channel: 'chromium' });

const ON = { enabled: true, leadDays: 1, hour: 8, showAmounts: true };
const bill = (over) => ({ id: 'b1', name: 'DSTV', categoryId: 'cat-utilities', amount: 9000, cadence: 'monthly', startDate: '2026-09-16', endDate: '', lastLoggedDate: null, active: true, accountId: null, notes: '', ...over });
const debt = (over) => ({ id: 'd1', name: 'Rent top-up', counterparty: 'Chidi', kind: 'iOwe', originalAmount: 200000, createdDate: '2026-08-01', dueDate: '2026-09-20', notes: '', status: 'active', payments: [{ id: 'p1', amount: 50000, date: '2026-08-20', note: '', txId: null }], ...over });

// Run computeSchedule in the page. `now` is [y, m, d, h] in the page's local time
// (default: the frozen test clock); each item gets `when`, its local 'YYYY-MM-DD HH'.
function schedule(page, data, prefs = ON, now = null) {
    return page.evaluate(([data, prefs, now]) => {
        const at = now ? new Date(now[0], now[1] - 1, now[2], now[3]).getTime() : Date.now();
        return window.steadyReminders.computeSchedule(data, prefs, at).map((it) => {
            const d = new Date(it.fireAt);
            return { ...it, when: `${ymd(d)} ${String(d.getHours()).padStart(2, '0')}` };
        });
    }, [data, prefs, now]);
}

const readStored = (page) => page.evaluate(() => window.steadyReminders.readSchedule());
const localMs = (page, y, m, d, h) => page.evaluate(([y, m, d, h]) => new Date(y, m - 1, d, h).getTime(), [y, m, d, h]);

test.describe('the reminder schedule', () => {
    test.skip(({ isMobile }) => isMobile, 'pure logic: runs once');

    test.beforeEach(async ({ page }) => { await openApp(page, EMPTY_STATE); });

    test('a bill due tomorrow gets a reminder the day before, one on the day and one if it goes unlogged', async ({ page }) => {
        const items = await schedule(page, { recurringExpenses: [bill()], debts: [] });
        const first = items.filter((it) => it.id.startsWith('bill:b1:2026-09-16:'));
        expect(first.map((it) => [it.id, it.when, it.title, it.tab])).toEqual([
            ['bill:b1:2026-09-16:before', '2026-09-15 08', 'DSTV is due tomorrow', 'income'],
            ['bill:b1:2026-09-16:due', '2026-09-16 08', 'DSTV is due today', 'income'],
            ['bill:b1:2026-09-16:overdue', '2026-09-17 08', 'DSTV is overdue', 'income'],
        ]);
        expect(first[1].body).toBe('₦9,000.00. Tap to log it once paid.');
        // All three are about the same payment, so each replaces the last in the tray.
        expect([...new Set(first.map((it) => it.tag))]).toEqual(['bill:b1:2026-09-16']);
        // The "due tomorrow" reminder stops mattering once the due-day one fires.
        expect(first[0].until).toBe(first[1].fireAt);
        // Monthly occurrences up to 90 days ahead (16 Oct, 16 Nov; 16 Dec is too far).
        expect(items.filter((it) => it.id.endsWith(':due')).map((it) => it.when)).toEqual(['2026-09-16 08', '2026-10-16 08', '2026-11-16 08']);
    });

    test('lead time and hour follow the settings', async ({ page }) => {
        const items = await schedule(page, { recurringExpenses: [bill({ startDate: '2026-09-20' })], debts: [] }, { ...ON, leadDays: 3, hour: 18 });
        const first = items.filter((it) => it.id.startsWith('bill:b1:2026-09-20:'));
        expect(first.map((it) => [it.when, it.title])).toEqual([
            ['2026-09-17 18', 'DSTV is due in 3 days'],
            ['2026-09-20 18', 'DSTV is due today'],
            ['2026-09-21 18', 'DSTV is overdue'],
        ]);
        // On the day only: no "before" reminders at all.
        const onDay = await schedule(page, { recurringExpenses: [bill()], debts: [] }, { ...ON, leadDays: 0 });
        expect(onDay.some((it) => it.id.endsWith(':before'))).toBe(false);
    });

    test('an unlogged bill from last week is overdue; logging it moves the schedule on', async ({ page }) => {
        const items = await schedule(page, { recurringExpenses: [bill({ id: 'b2', startDate: '2026-09-10' })], debts: [] });
        const past = items.filter((it) => it.id.startsWith('bill:b2:2026-09-10:'));
        expect(past.map((it) => [it.id, it.when, it.title])).toEqual([['bill:b2:2026-09-10:overdue', '2026-09-11 08', 'DSTV is overdue']]);
        expect(past[0].body).toBe('₦9,000.00 was due on 10 Sep. Tap to log it once paid.');
        expect(items.some((it) => it.id === 'bill:b2:2026-10-10:due')).toBe(true);

        // Logged on 10 Sep: the next one is 10 Oct, and nothing about September is left.
        const logged = await schedule(page, { recurringExpenses: [bill({ id: 'b2', startDate: '2026-09-10', lastLoggedDate: '2026-09-10' })], debts: [] });
        expect(logged.some((it) => it.id.includes(':2026-09-10:'))).toBe(false);
        expect(logged[0].id).toBe('bill:b2:2026-10-10:before');
    });

    test('ended, paused and long-forgotten bills give nothing', async ({ page }) => {
        const items = await schedule(page, { recurringExpenses: [
            bill({ id: 'ended', startDate: '2026-08-01', lastLoggedDate: '2026-08-01', endDate: '2026-08-31' }),
            bill({ id: 'paused', active: false }),
            bill({ id: 'ancient', startDate: '2026-06-01', cadence: 'weekly', endDate: '2026-07-01' }),
        ], debts: [] });
        expect(items).toEqual([]);
        // Never logged since long ago: the old ones are too old to mention, but
        // the coming ones are still reminded about (no matter how far back it started).
        const forgotten = await schedule(page, { recurringExpenses: [bill({ id: 'old', cadence: 'weekly', startDate: '2020-01-06' })], debts: [] });
        expect(forgotten.filter((it) => it.id.endsWith(':due')).length).toBeGreaterThanOrEqual(12);
        expect(forgotten[0].when.slice(0, 10) >= '2026-09-15').toBe(true);
        // A bill that ends part-way stops at its end date.
        const ending = await schedule(page, { recurringExpenses: [bill({ endDate: '2026-10-31' })], debts: [] });
        expect(ending.filter((it) => it.id.endsWith(':due')).map((it) => it.when)).toEqual(['2026-09-16 08', '2026-10-16 08']);
    });

    test('weekly and fortnightly bills are spaced by their cadence', async ({ page }) => {
        const days = (items) => items.filter((it) => it.id.endsWith(':due')).map((it) => it.when.slice(0, 10));
        const weekly = days(await schedule(page, { recurringExpenses: [bill({ cadence: 'weekly', startDate: '2026-09-18' })], debts: [] }));
        expect(weekly.slice(0, 4)).toEqual(['2026-09-18', '2026-09-25', '2026-10-02', '2026-10-09']);
        expect(weekly.length).toBe(13); // 18 Sep to 11 Dec: within 90 days
        const fortnightly = days(await schedule(page, { recurringExpenses: [bill({ cadence: 'biweekly', startDate: '2026-09-18' })], debts: [] }));
        expect(fortnightly.slice(0, 3)).toEqual(['2026-09-18', '2026-10-02', '2026-10-16']);
    });

    test('monthly bills on the 31st fall on the last day of shorter months', async ({ page }) => {
        const items = await schedule(page, { recurringExpenses: [bill({ startDate: '2027-01-31' })], debts: [] }, ON, [2027, 1, 20, 10]);
        expect(items.filter((it) => it.id.endsWith(':due')).map((it) => it.when.slice(0, 10)))
            .toEqual(['2027-01-31', '2027-02-28', '2027-03-31']); // 30 Apr is over 90 days ahead
    });

    test('a loan you owe: before, on the day, then weekly overdue reminders for 8 weeks', async ({ page }) => {
        const items = await schedule(page, { recurringExpenses: [], debts: [debt()] });
        expect(items.slice(0, 2).map((it) => [it.id, it.when, it.title, it.tab])).toEqual([
            ['debt:d1:2026-09-20:iOwe:before', '2026-09-19 08', 'Your loan from Chidi is due tomorrow', 'debts'],
            ['debt:d1:2026-09-20:iOwe:due', '2026-09-20 08', 'Your loan from Chidi is due today', 'debts'],
        ]);
        expect(items[1].body).toBe('₦150,000.00 left to repay. Tap to record a payment.');
        const overdue = items.slice(2);
        expect(overdue.map((it) => it.id)).toEqual([1, 2, 3, 4, 5, 6, 7, 8].map((n) => `debt:d1:2026-09-20:iOwe:${n}`));
        expect(overdue.map((it) => it.when.slice(0, 10))).toEqual(['2026-09-21', '2026-09-28', '2026-10-05', '2026-10-12', '2026-10-19', '2026-10-26', '2026-11-02', '2026-11-09']);
        expect([...new Set(overdue.map((it) => it.title))]).toEqual(['Your loan from Chidi is overdue']);
        // One loan, one tag: each weekly nudge replaces last week's in the tray.
        expect([...new Set(items.map((it) => it.tag))]).toEqual(['debt:d1:2026-09-20:iOwe']);

        // Settled, fully repaid, or without a due date: nothing.
        expect(await schedule(page, { recurringExpenses: [], debts: [
            debt({ id: 'settled', status: 'settled' }),
            debt({ id: 'repaid', payments: [{ id: 'p', amount: 200000, date: '2026-09-01' }] }),
            debt({ id: 'nodate', dueDate: '' }),
        ] })).toEqual([]);

        // Already late: only the weekly nudges from the past 30 days on.
        const late = await schedule(page, { recurringExpenses: [], debts: [debt({ dueDate: '2026-08-01' })] });
        expect(late.map((it) => it.when.slice(0, 10))).toEqual(['2026-08-23', '2026-08-30', '2026-09-06', '2026-09-13', '2026-09-20']);
    });

    test('money someone owes you: weekly overdue reminders after the due date', async ({ page }) => {
        const items = await schedule(page, { recurringExpenses: [], debts: [debt({ id: 'd2', counterparty: 'Emeka', kind: 'owedToMe', originalAmount: 15000, payments: [], dueDate: '2026-09-10' })] });
        expect(items).toHaveLength(8);
        expect(items[0]).toMatchObject({ id: 'debt:d2:2026-09-10:owedToMe:1', title: "Emeka's repayment is overdue", tab: 'debts', body: '₦15,000.00 still to collect; it was due on 10 Sep. Tap to record what you have received.' });
        expect(items[0].when).toBe('2026-09-11 08');
        expect(items[1].when).toBe('2026-09-18 08');
    });

    test('with "Show amounts" off, no amount appears anywhere', async ({ page }) => {
        const data = { recurringExpenses: [bill(), bill({ id: 'b2', startDate: '2026-09-10' }), ...RICH_STATE.recurringExpenses], debts: [debt(), ...RICH_STATE.debts] };
        const withAmounts = await schedule(page, data);
        expect(withAmounts.some((it) => it.body.includes('₦'))).toBe(true);
        const hidden = await schedule(page, data, { ...ON, showAmounts: false });
        expect(hidden.length).toBe(withAmounts.length);
        for (const it of hidden) {
            expect(`${it.title} ${it.body}`).not.toMatch(/₦|\d{1,3},\d{3}/);
        }
        expect(hidden.find((it) => it.id === 'bill:b1:2026-09-16:due').body).toBe('Tap to log it once paid.');
    });

    test('turned off means no schedule; ids stay the same when it is worked out again', async ({ page }) => {
        const data = { recurringExpenses: [bill(), ...RICH_STATE.recurringExpenses], debts: [debt(), ...RICH_STATE.debts] };
        expect(await schedule(page, data, { ...ON, enabled: false })).toEqual([]);
        expect(await schedule(page, data, null)).toEqual([]);

        const morning = (await schedule(page, data, ON, [2026, 9, 15, 7])).map((it) => it.id);
        const evening = (await schedule(page, data, ON, [2026, 9, 15, 21])).map((it) => it.id);
        expect(morning.length).toBeGreaterThan(10);
        expect(evening).toEqual(morning);
        expect(new Set(morning).size).toBe(morning.length); // unique
    });
});

test('settings: turning reminders on saves them on this device and writes the schedule', async ({ page, context }) => {
    test.slow(); // several scenarios in one test; can pass 30 s on a busy machine
    const errors = trackPageErrors(page);
    await context.grantPermissions(['notifications']);
    await openApp(page, { ...RICH_STATE, recurringExpenses: [bill()] });
    await goToTab(page, 'settings');

    const status = page.locator('#reminders-status');
    await expect(status).toHaveText('Off');
    await page.locator('#reminders-enabled').check();
    // Not installed, so no background sync: reminders show while Steady is open.
    await expect(status).toHaveText('While Steady is open');
    await expect(status).toHaveClass(/is-on/);
    await expect(page.locator('#reminders-note')).toContainText('install Steady');

    const conn = () => page.evaluate(() => JSON.parse(localStorage.getItem('steady_connections')).reminders);
    expect(await conn()).toEqual({ enabled: true, leadDays: 1, hour: 8, showAmounts: true });
    await expect.poll(async () => (await readStored(page)).items.length).toBeGreaterThan(0);
    let stored = await readStored(page);
    expect(stored.prefs.enabled).toBe(true);
    const titles = stored.items.map((it) => it.title);
    expect(titles).toEqual(expect.arrayContaining(['DSTV is due today', "Tunde's repayment is overdue", 'Your loan from Chinedu Okafor is due today']));
    // Only what a notification needs is stored.
    expect(stored.items.every((it) => Object.keys(it).every((k) => ['id', 'tag', 'fireAt', 'until', 'title', 'body', 'tab'].includes(k)))).toBe(true);

    // Change the options and save.
    await page.locator('#reminders-lead').selectOption('3');
    await page.locator('#reminders-hour').selectOption('18');
    await page.locator('#reminders-amounts').uncheck();
    await page.locator('#reminders-settings-form button[type="submit"]').click();
    await expect.poll(conn).toEqual({ enabled: true, leadDays: 3, hour: 18, showAmounts: false });
    await expect.poll(async () => (await readStored(page)).prefs.hour).toBe(18);
    stored = await readStored(page);
    expect(stored.items.some((it) => /₦/.test(it.title + it.body))).toBe(false);
    expect(stored.items.every((it) => new Date(it.fireAt).getHours() === 18)).toBe(true);

    // Adding a bill updates the stored schedule (after every save).
    await page.evaluate(() => {
        state.recurringExpenses.push({ id: 'b-new', name: 'Gym', categoryId: 'cat-health', amount: 25000, cadence: 'monthly', startDate: '2026-09-25', endDate: '', lastLoggedDate: null, active: true, accountId: null, notes: '' });
        saveData();
    });
    await expect.poll(async () => (await readStored(page)).items.some((it) => it.id === 'bill:b-new:2026-09-25:due')).toBe(true);

    // Turning it off clears the schedule.
    await page.locator('#reminders-enabled').uncheck();
    await expect(status).toHaveText('Off');
    await expect.poll(async () => (await readStored(page)).items).toEqual([]);
    expect((await readStored(page)).prefs.enabled).toBe(false);
    expect((await conn()).enabled).toBe(false);

    // None of it is in the app data that gets exported, backed up and summarised.
    const raw = await page.evaluate(() => localStorage.getItem('96orge_budget_state'));
    expect(raw).not.toMatch(/leadDays|showAmounts|"reminders"/);
    expect(errors).toEqual([]);
});

test('settings: the block fits a phone screen and says nothing is sent anywhere', async ({ page, context }) => {
    await context.grantPermissions(['notifications']);
    await page.setViewportSize({ width: 360, height: 780 });
    await openApp(page, RICH_STATE);
    await goToTab(page, 'settings');
    const block = page.locator('#reminders-feature');
    await block.scrollIntoViewIfNeeded();
    await expect(block).toContainText('Nothing is sent anywhere');
    await expect(block).toContainText('iPhones only show them while Steady is open');
    await page.locator('#reminders-enabled').check();
    await expect(page.locator('#reminders-status')).toHaveText('While Steady is open');
    const fits = await page.evaluate(() => {
        const box = document.getElementById('reminders-feature').getBoundingClientRect();
        return { page: document.documentElement.scrollWidth <= window.innerWidth, block: box.left >= 0 && box.right <= window.innerWidth };
    });
    expect(fits).toEqual({ page: true, block: true });
    // One primary action; the test button is a quiet text button beside it.
    await expect(block.locator('.btn-primary')).toHaveCount(1);
    await expect(page.locator('#reminders-test')).toHaveClass(/btn-text/);
});

test('settings: without permission reminders stay off and say how to allow them', async ({ page }) => {
    await openApp(page, RICH_STATE);
    await goToTab(page, 'settings');
    // Playwright dismisses permission prompts it hasn't been told to grant: the browser answers 'denied'.
    await page.locator('#reminders-enabled').click();
    await expect(page.locator('#reminders-enabled')).not.toBeChecked();
    await expect(page.locator('.toast').last()).toContainText('Notifications are blocked for this site');
    expect(await page.evaluate(() => (JSON.parse(localStorage.getItem('steady_connections')).reminders || {}).enabled)).toBeFalsy();
    await expect(page.locator('#reminders-status')).toHaveText('Blocked');
    await expect(page.locator('#reminders-status')).not.toHaveClass(/is-on/);
    await expect(page.locator('#reminders-note')).toBeVisible();
    await expect(page.locator('#reminders-note')).toContainText('Site settings');

    // The test button explains rather than failing quietly.
    await page.locator('.toast').evaluateAll((els) => els.forEach((el) => el.remove()));
    await page.locator('#reminders-test').click();
    await expect(page.locator('.toast').last()).toContainText('Notifications are blocked for this site');
    await expect(page.locator('#reminders-test')).toBeEnabled();
});

test('settings: a browser without notifications says so and hides the controls', async ({ page }) => {
    await page.addInitScript(() => { delete window.Notification; });
    const errors = trackPageErrors(page);
    await openApp(page, RICH_STATE);
    await goToTab(page, 'settings');
    await expect(page.locator('#reminders-status')).toHaveText('Not supported');
    await expect(page.locator('#reminders-note')).toBeVisible();
    await expect(page.locator('#reminders-note')).toContainText('add Steady to the Home Screen');
    await expect(page.locator('#reminders-enabled')).toBeHidden();
    await expect(page.locator('#reminders-lead')).toBeHidden();
    await expect(page.locator('#reminders-test')).toBeHidden();
    expect(errors).toEqual([]);
});

test('a ?tab= link from a notification opens that page and tidies the address', async ({ page }) => {
    await openApp(page, RICH_STATE);
    await page.goto('/?tab=income');
    await expect(page.locator('#view-income')).toHaveClass(/\bactive\b/);
    await expect(page.locator('#page-title')).toHaveText('Income & Recurring');
    await expect.poll(() => page.evaluate(() => location.search)).toBe('');

    await page.goto('/?tab=nonsense');
    await expect(page.locator('#page-title')).toHaveText('Dashboard');
    await expect.poll(() => page.evaluate(() => location.search)).toBe('');
});

test('a message from the service worker switches to the right page', async ({ page }) => {
    await openApp(page, RICH_STATE);
    const send = (data) => page.evaluate((data) => navigator.serviceWorker.dispatchEvent(new MessageEvent('message', { data })), data);
    await send({ type: 'steady-open-tab', tab: 'debts' });
    await expect(page.locator('#view-debts')).toHaveClass(/\bactive\b/);
    await send({ type: 'steady-open-tab', tab: '<img src=x onerror=alert(1)>' });
    await send({ type: 'something-else', tab: 'goals' });
    await expect(page.locator('#view-debts')).toHaveClass(/\bactive\b/);
});

test.describe('the service worker', () => {
    test.skip(({ isMobile }) => isMobile, 'runs once');
    test.use({ serviceWorkers: 'allow' });
    // Starting a service worker and showing notifications is slow on a busy machine.
    test.describe.configure({ timeout: 90000 });

    // Headless Chromium has no notification tray: it closes a notification by itself
    // about 25 s after showing it, where a browser keeps it in the tray until it's dealt
    // with. A test on a busy machine can take longer than that between showing a reminder
    // and reading the tray, so here notifications stay until closed, as in a real tray:
    // the page and the worker's script both show them with requireInteraction.
    const STAY_IN_TRAY = `{
        const show = ServiceWorkerRegistration.prototype.showNotification;
        ServiceWorkerRegistration.prototype.showNotification = function (title, options) {
            return show.call(this, title, { ...options, requireInteraction: true });
        };
    }`;
    test.beforeEach(async ({ context }) => {
        await context.addInitScript(STAY_IN_TRAY);
        await context.route('**/sw.js', async (route) => {
            const response = await route.fetch();
            await route.fulfill({ response, body: `${STAY_IN_TRAY}\n${await response.text()}` });
        });
    });

    // The page's clock is frozen, the worker's isn't: every check passes `now`.
    // A long reply timeout: on a busy machine the worker can take more than the default 10 s to answer.
    const check = (page, now) => page.evaluate((now) => window.steadyReminders.checkNow(now, { replyMs: 30000 }), now);
    const shownTitles = (page) => page.evaluate(async () => (await (await navigator.serviceWorker.ready).getNotifications()).map((n) => n.title).sort());
    const shownTags = (page) => page.evaluate(async () => (await (await navigator.serviceWorker.ready).getNotifications()).map((n) => n.tag).sort());
    const withReminders = { connections: { fxAuto: false, reminders: ON } };
    // Another tab in front, so Steady is no longer the focused window.
    async function leaveSteady(context) {
        const other = await context.newPage();
        await other.goto('about:blank');
        await other.bringToFront();
        return other;
    }

    test('shows due reminders once, and not while you are looking at Steady', async ({ page, context }) => {
        const errors = trackPageErrors(page);
        await context.grantPermissions(['notifications']);
        await openApp(page, { ...EMPTY_STATE, recurringExpenses: [bill()] });
        await page.evaluate(() => navigator.serviceWorker.ready);
        await goToTab(page, 'settings');
        await page.locator('#reminders-enabled').check();
        await expect(page.locator('#reminders-status')).toHaveText('While Steady is open');
        await expect.poll(async () => (await readStored(page)).items.length).toBeGreaterThan(0);

        const nextMorning = await localMs(page, 2026, 9, 16, 9);
        // Steady is open and focused: the in-app banner covers it, and nothing is marked.
        const inFront = await check(page, nextMorning);
        expect(inFront).toMatchObject({ reason: 'app-in-front', shown: [], waiting: ['bill:b1:2026-09-16:due'] });
        expect(await shownTitles(page)).toEqual([]);
        expect((await readStored(page)).notified).toEqual({});

        await leaveSteady(context);
        const away = await check(page, nextMorning);
        expect(away).toMatchObject({ reason: 'shown', shown: ['bill:b1:2026-09-16:due'] });
        const notes = await page.evaluate(async () => (await (await navigator.serviceWorker.ready).getNotifications()).map((n) => ({ title: n.title, body: n.body, tag: n.tag, data: n.data })));
        expect(notes).toEqual([{ title: 'DSTV is due today', body: '₦9,000.00. Tap to log it once paid.', tag: 'bill:b1:2026-09-16', data: { tab: 'income' } }]);
        expect(Object.keys((await readStored(page)).notified)).toEqual(['bill:b1:2026-09-16:due']);

        // A second check doesn't repeat it.
        expect(await check(page, nextMorning + 60000)).toMatchObject({ reason: 'nothing-due', shown: [] });
        expect(await shownTitles(page)).toEqual(['DSTV is due today']);
        expect(errors).toEqual([]);
    });

    test('shows at most three, then one summary; skips stale and superseded ones', async ({ page, context }) => {
        await context.grantPermissions(['notifications']);
        await openApp(page, EMPTY_STATE);
        await page.evaluate(() => navigator.serviceWorker.ready);
        const now = await localMs(page, 2026, 9, 16, 9);
        const hour = 3600 * 1000;
        await page.evaluate(([now, hour]) => {
            const it = (id, ago, extra) => ({ id: `bill:${id}`, fireAt: now - ago * hour, title: `Reminder ${id}`, body: 'Body', tab: 'income', ...extra });
            window.steadyOnline.conn.reminders = { enabled: true, leadDays: 1, hour: 8, showAmounts: true };
            window.steadyOnline.saveConn();
            return window.steadyReminders.writeSchedule([
                it('a', 1), it('b', 2), it('c', 3), it('d', 4), it('e', 5),
                it('stale', 8 * 24),                         // over a week old
                it('superseded', 6, { until: now - hour }),  // replaced by a newer reminder
                it('future', -2),                            // not yet
            ], window.steadyOnline.conn.reminders);
        }, [now, hour]);

        await leaveSteady(context);
        const result = await check(page, now);
        expect(result.shown).toEqual(['bill:a', 'bill:b', 'bill:c']);
        expect(result.summarised).toEqual(['bill:d', 'bill:e']);
        expect(await shownTitles(page)).toEqual(['2 more bills and loans need attention', 'Reminder a', 'Reminder b', 'Reminder c']);
        expect(Object.keys((await readStored(page)).notified).sort()).toEqual(['bill:a', 'bill:b', 'bill:c', 'bill:d', 'bill:e']);

        // Dealt with (no longer in the schedule): out of the tray. The summary stays
        // while anything it counted is left, then goes too.
        const close = (tags) => page.evaluate((tags) => window.steadyReminders.closeResolved(tags.map((tag) => ({ tag }))), tags);
        expect((await close(['bill:a', 'bill:d'])).sort()).toEqual(['bill:b', 'bill:c']);
        expect(await shownTitles(page)).toEqual(['2 more bills and loans need attention', 'Reminder a']);
        expect(await close(['bill:a'])).toEqual(['steady-reminders-more']);
        expect(await shownTitles(page)).toEqual(['Reminder a']);

        // Turned off: the worker shows nothing, even with a schedule left behind.
        await page.evaluate((now) => window.steadyReminders.writeSchedule([{ id: 'late', fireAt: now, title: 'Late', body: '', tab: 'income' }], { enabled: false }), now);
        expect(await check(page, now + hour)).toMatchObject({ shown: [], reason: 'nothing-due' });

        // Turning reminders off on this device takes the rest out of the tray.
        await page.evaluate(() => {
            window.steadyOnline.conn.reminders = { ...window.steadyOnline.conn.reminders, enabled: false };
            window.steadyOnline.saveConn();
            return window.steadyReminders.refreshNow();
        });
        expect(await shownTitles(page)).toEqual([]);
    });

    test('a reminder that has been dealt with leaves the tray; weekly loan nudges replace each other', async ({ page, context }) => {
        const errors = trackPageErrors(page);
        await context.grantPermissions(['notifications']);
        await openApp(page, { ...RICH_STATE, recurringExpenses: [bill({ startDate: '2026-09-10' })], debts: [debt({ dueDate: '2026-09-01' })] }, withReminders);
        await page.evaluate(() => navigator.serviceWorker.ready);
        await expect.poll(async () => (await readStored(page)).items.length).toBeGreaterThan(0);
        await leaveSteady(context);

        const now = await page.evaluate(() => Date.now()); // the frozen 15 Sep, 10:00
        expect((await check(page, now)).shown.sort()).toEqual(['bill:b1:2026-09-10:overdue', 'debt:d1:2026-09-01:iOwe:2']);
        expect(await shownTags(page)).toEqual(['bill:b1:2026-09-10', 'debt:d1:2026-09-01:iOwe']);

        // A week later the next nudge about the loan replaces last week's.
        expect((await check(page, now + 7 * 24 * 3600 * 1000)).shown).toEqual(['debt:d1:2026-09-01:iOwe:3']);
        expect(await shownTags(page)).toEqual(['bill:b1:2026-09-10', 'debt:d1:2026-09-01:iOwe']);

        // Logging the bill takes "DSTV is overdue" out of the tray...
        await page.evaluate(() => logRecurringExpense('b1'));
        await expect.poll(() => shownTags(page)).toEqual(['debt:d1:2026-09-01:iOwe']);
        // ...and repaying the rest of the loan takes its reminder away too.
        await page.evaluate(() => { state.debts[0].payments.push({ id: 'p2', amount: 150000, date: '2026-09-15', note: '', txId: null }); saveData(); });
        await expect.poll(() => shownTags(page)).toEqual([]);
        expect(errors).toEqual([]);
    });

    test('a bill logged just before leaving Steady is not reminded about', async ({ page, context }) => {
        await context.grantPermissions(['notifications']);
        await openApp(page, { ...RICH_STATE, recurringExpenses: [bill({ startDate: '2026-09-10' })], debts: [] }, withReminders);
        await page.evaluate(() => navigator.serviceWorker.ready);
        await expect.poll(async () => (await readStored(page)).items.some((it) => it.id === 'bill:b1:2026-09-10:overdue')).toBe(true);
        await leaveSteady(context);
        // The save and the check happen together, before the debounced recompute would run.
        const result = await page.evaluate(() => { logRecurringExpense('b1'); return window.steadyReminders.checkNow(Date.now(), { replyMs: 30000 }); });
        expect(result).toMatchObject({ shown: [], summarised: [], reason: 'nothing-due' });
        expect(await shownTitles(page)).toEqual([]);
        expect((await readStored(page)).items.some((it) => it.id.includes(':2026-09-10:'))).toBe(false);
    });

    test('Steady asks for a check on start-up, when you switch away and every 15 minutes', async ({ page, context }) => {
        await context.grantPermissions(['notifications']);
        await openApp(page, { ...RICH_STATE, recurringExpenses: [bill()] }, withReminders);
        // Count the page's requests to the worker, and catch the 15-minute timer. Added
        // after openApp, then reloaded, so it wraps the test clock's setInterval.
        await page.addInitScript(() => {
            window.__checks = 0;
            const post = ServiceWorker.prototype.postMessage;
            ServiceWorker.prototype.postMessage = function (msg, ...rest) {
                if (msg && msg.type === 'steady-check-reminders') window.__checks++;
                return post.call(this, msg, ...rest);
            };
            window.__every15 = [];
            const every = window.setInterval;
            window.setInterval = function (fn, ms, ...rest) {
                if (ms === 15 * 60 * 1000) window.__every15.push(fn);
                return every.call(this, fn, ms, ...rest);
            };
        });
        await page.reload();
        await expect(page.locator('#page-title')).toHaveText('Dashboard');
        const checks = () => page.evaluate(() => window.__checks);
        await expect.poll(checks).toBeGreaterThanOrEqual(1); // on start-up

        // The worker's clock is the real one: put a reminder due a minute ago (real time).
        const realNow = Date.now();
        await page.evaluate((fireAt) => window.steadyReminders.writeSchedule([
            { id: 'bill:b1:real:due', tag: 'bill:b1:real', fireAt, title: 'DSTV is due today', body: 'Tap to log it once paid.', tab: 'income' },
        ], { enabled: true, leadDays: 1, hour: 8, showAmounts: true }), realNow - 60000);

        // Switching away from Steady asks the worker, which shows it.
        const before = await checks();
        await leaveSteady(context);
        await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
        await expect.poll(checks).toBeGreaterThan(before);
        await expect.poll(() => shownTitles(page), { timeout: 15000 }).toEqual(['DSTV is due today']);

        // And every 15 minutes while it stays open.
        expect(await page.evaluate(() => window.__every15.length)).toBe(1);
        const beforeTimer = await checks();
        await page.evaluate(() => window.__every15[0]());
        await expect.poll(checks).toBeGreaterThan(beforeTimer);
    });

    test('"Send a test notification" shows one straight away', async ({ page, context }) => {
        await context.grantPermissions(['notifications']);
        await openApp(page, EMPTY_STATE);
        await page.evaluate(() => navigator.serviceWorker.ready);
        await goToTab(page, 'settings');
        await page.locator('#reminders-test').click();
        await expect(page.locator('.toast').last()).toContainText('Test notification sent');
        const notes = () => page.evaluate(async () => (await (await navigator.serviceWorker.ready).getNotifications()).map((n) => ({ title: n.title, tag: n.tag, data: n.data })));
        await expect.poll(notes).toEqual([{ title: 'Test reminder from Steady', tag: 'steady-test', data: { tab: 'settings' } }]);
        // Turning reminders on (which tidies dealt-with reminders) leaves it alone.
        await page.locator('#reminders-enabled').check();
        await expect(page.locator('#reminders-status')).toHaveText('While Steady is open');
        await expect.poll(async () => ((await readStored(page)).prefs || {}).enabled).toBe(true);
        expect(await shownTitles(page)).toEqual(['Test reminder from Steady']);
    });
});

// While Steady is in front, the service worker holds reminders back and relies on the
// in-app banner, so the banner must list every kind of reminder: here, a loan you owe.
test('the in-app banner lists a loan you owe that is overdue', async ({ page }) => {
    const loan = { id: 'd1', name: 'Laptop loan', counterparty: 'Chidi', kind: 'iOwe', originalAmount: 50000, createdDate: '2026-08-01', dueDate: '2026-09-10', notes: '', status: 'active', payments: [] };
    await openApp(page, { ...EMPTY_STATE, debts: [loan] });
    await expect(page.locator('#reminders-banner')).toContainText(/You owe "Laptop loan" — \d+d overdue/);
});
