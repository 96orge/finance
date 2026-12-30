import { test, expect } from '@playwright/test';
import { openApp, goToTab, RICH_STATE } from './helpers.js';

const gtb = { id: 'gtb', name: 'GTBank', type: 'bank', openingBalance: 80000, currency: 'NGN', notes: '', archived: false };
const tx = (id, type, amount, categoryId, date, accountId = 'gtb') =>
    ({ id, title: id, type, amount, categoryId, date, notes: '', accountId });
const entry = (id, kind, amount, extra = {}) =>
    ({ id, kind, amount, date: '2026-09-10', note: '', accountId: 'gtb', preCounted: false, ...extra });
const uncle = (...entries) => ({ id: 'uncle', name: 'Uncle', entries });
const debt = (extra = {}) => ({
    id: 'd', name: 'Money from Uncle', counterparty: 'Uncle', kind: 'iOwe', originalAmount: 120000,
    createdDate: '2026-09-01', dueDate: null, notes: '', status: 'active', payments: [], ...extra
});

const totals = (page) => page.evaluate(() => ({
    month: monthTotals(), netWorth: netWorth(), safe: computeSafeToSpend().safeMonth,
    bank: accountBalance(state.accounts[0]), held: state.held.map(heldBalance),
}));

async function confirmForm(page, form) {
    await page.locator(`${form} button[type="submit"]`).click(); // review
    await page.locator(`${form} button[type="submit"]`).click(); // confirm
}

test('money received and spent for someone moves the bank balance but not your own totals', async ({ page }) => {
    await openApp(page, { accounts: [gtb], transactions: [], settings: { primaryAccountId: 'gtb' } });
    const before = await totals(page);

    await goToTab(page, 'held');
    await page.locator('#btn-add-held-person').click();
    await page.locator('#held-person-name').fill('Uncle');
    await page.locator('#held-person-form button[type="submit"]').click();

    const card = page.locator('.held-card');
    await card.locator('[data-held-action="in"]').click();
    await page.locator('#held-amount').fill('150000');
    await page.locator('#held-entry-form button[type="submit"]').click();
    await expect(page.locator('#held-entry-form .review-panel')).toContainText('₦150,000.00 left');
    expect((await totals(page)).held).toEqual([0]); // nothing saved before the confirm
    await page.locator('#held-entry-form button[type="submit"]').click();
    await expect(card.locator('.held-card-balance')).toHaveText('₦150,000.00 left');

    await card.locator('[data-held-action="out"]').click();
    await expect(page.locator('#held-counted-row')).toBeHidden();
    await page.locator('#held-amount').fill('30000');
    await page.locator('#held-note').fill('Drugs');
    await confirmForm(page, '#held-entry-form');
    await expect(card.locator('.held-card-balance')).toHaveText('₦120,000.00 left');

    const after = await totals(page);
    expect(after).toEqual({ ...before, bank: 200000, held: [120000] });

    await goToTab(page, 'networth');
    await expect(page.locator('.account-balance')).toHaveText('₦200,000.00');
    await expect(page.locator('.account-split')).toContainText('Yours ₦80,000.00');
    await expect(page.locator('.account-split')).toContainText('Held for others ₦120,000.00');
});

test('a record can be corrected or deleted from the history', async ({ page }) => {
    await openApp(page, { accounts: [gtb], transactions: [], held: [uncle(entry('a', 'in', 50000), entry('b', 'out', 10000))] });
    await goToTab(page, 'held');
    await page.locator('.held-card summary').click();
    await page.locator('[data-entry-id="b"]').click();
    await page.locator('#held-amount').fill('15000');
    await confirmForm(page, '#held-entry-form');
    expect((await totals(page)).held).toEqual([35000]);

    await page.locator('[data-entry-id="b"]').click(); // the history stays open
    await page.locator('#btn-delete-held-entry').click();
    await page.locator('#btn-confirm-modal-ok').click();
    await expect(page.locator('.held-card-balance')).toHaveText('₦50,000.00 left');
    expect((await totals(page)).bank).toBe(130000);
});

test('money already in the opening balance is split out without moving the balance', async ({ page }) => {
    await openApp(page, { accounts: [gtb], transactions: [], held: [uncle(entry('a', 'in', 50000, { preCounted: true }))] });
    expect(await totals(page)).toMatchObject({ bank: 80000, netWorth: 30000, held: [50000] });
});

test('warns when you dip into their money, and says when they owe you', async ({ page }) => {
    await openApp(page, {
        accounts: [gtb],
        transactions: [tx('rent', 'expense', 100000, 'cat-housing', '2026-09-11')],
        held: [uncle(entry('a', 'in', 50000)), { id: 'ada', name: 'Ada', entries: [entry('b', 'out', 3000)] }],
    });
    // Cash is 80,000 + 50,000 − 3,000 − 100,000 = 27,000, but 50,000 of it should be Uncle's.
    await expect(page.locator('#reminders-banner')).toContainText("You've used ₦23,000.00 of other people's money");
    await goToTab(page, 'held');
    await expect(page.locator('.held-warning')).toContainText('₦23,000.00');
    await expect(page.locator('.held-card', { hasText: 'Ada' })).toContainText('Owes you ₦3,000.00');
});

test('"Whose money?" when adding or editing a transaction sends it to that person', async ({ page }) => {
    await openApp(page, {
        accounts: [gtb], settings: { primaryAccountId: 'gtb' },
        transactions: [tx('From uncle', 'income', 60000, 'cat-gift', '2026-09-05')], held: [uncle()],
    });
    await goToTab(page, 'transactions');
    await page.locator('.tx-row').click();
    await page.locator('#tx-owner').selectOption('uncle');
    await expect(page.locator('#tx-category-group')).toBeHidden();
    await page.locator('#transaction-form button[type="submit"]').click();
    await expect(page.locator('.tx-row')).toHaveCount(0);
    expect(await totals(page)).toMatchObject({ month: { income: 0, expense: 0 }, bank: 140000, held: [60000] });

    await page.evaluate(() => openTxModal());
    await expect(page.locator('#tx-owner')).toHaveValue('');
    await expect(page.locator('#tx-category-group')).toBeVisible();
    await page.locator('#tx-title').fill('Fuel for his car');
    await page.locator('#tx-amount').fill('20000');
    await page.locator('#tx-owner').selectOption('uncle');
    await page.locator('#transaction-form button[type="submit"]').click();
    expect(await totals(page)).toMatchObject({ month: { income: 0, expense: 0 }, bank: 120000, held: [40000] });
});

test('"Whose money?" stays out of the way until someone is added', async ({ page }) => {
    await openApp(page, { accounts: [gtb], transactions: [] });
    await page.evaluate(() => openTxModal());
    await expect(page.locator('#tx-owner-group')).toBeHidden();
});

test.describe('moving a debt', () => {
    const open = async (page) => {
        await goToTab(page, 'debts');
        await page.locator('.held-move-link').click();
    };

    test('that was also logged as income: both sides leave your own totals, the bank balance stays', async ({ page }) => {
        await openApp(page, {
            accounts: [gtb],
            transactions: [
                tx('salary', 'income', 300000, 'cat-salary', '2026-09-01'),
                tx('Transfer from uncle', 'income', 120000, 'cat-gift', '2026-09-02'),
                tx('repay', 'expense', 40000, 'cat-debt', '2026-09-06'),
            ],
            debts: [debt({ payments: [{ id: 'p', amount: 40000, date: '2026-09-06', note: 'Drugs', txId: 'repay' }] })],
        });
        const before = await totals(page);
        await open(page);
        await expect(page.locator('#held-how-income')).toBeChecked(); // matching income found
        await page.locator('#held-move-form button[type="submit"]').click();
        const review = page.locator('#held-move-form .review-panel');
        await expect(review.locator('.review-row', { hasText: 'Taken out of your income' })).toContainText('₦120,000.00');
        await expect(review.locator('.review-row', { hasText: 'Taken out of your spending' })).toContainText('₦40,000.00');
        await expect(review).toContainText('₦80,000.00 left');
        await expect(review).not.toContainText('GTBank balance');
        await page.locator('#held-move-form button[type="submit"]').click();
        await expect(page.locator('.held-card-balance')).toHaveText('₦80,000.00 left');

        const after = await totals(page);
        expect(after).toMatchObject({ month: { income: 300000, expense: 0 }, bank: before.bank, netWorth: before.netWorth, held: [80000] });
        expect(await page.evaluate(() => state.debts.length)).toBe(0);
    });

    test('that was only a debt: the money is added to the account you pick', async ({ page }) => {
        await openApp(page, {
            accounts: [gtb],
            transactions: [tx('repay', 'expense', 40000, 'cat-debt', '2026-09-06')],
            debts: [debt({ payments: [
                { id: 'p', amount: 40000, date: '2026-09-06', note: 'Drugs', txId: 'repay' },
                { id: 'q', amount: 10000, date: '2026-09-07', note: 'Cash', txId: null },
            ] })],
        });
        await open(page);
        await page.locator('#held-move-account').selectOption('gtb');
        await page.locator('#held-move-form button[type="submit"]').click();
        // 80,000 − 40,000 before; 80,000 + 120,000 − 40,000 − 10,000 after.
        await expect(page.locator('#held-move-form .review-panel')).toContainText('₦40,000.00 → ₦150,000.00');
        await page.locator('#held-move-form button[type="submit"]').click();
        await expect(page.locator('.held-card-balance')).toHaveText('₦70,000.00 left');
        expect(await totals(page)).toMatchObject({ month: { income: 0, expense: 0 }, bank: 150000, netWorth: 80000, held: [70000] });
    });

    test('whose money the balance already includes: the balance stays as it is', async ({ page }) => {
        await openApp(page, {
            accounts: [{ ...gtb, openingBalance: 200000 }], transactions: [],
            debts: [debt({ payments: [{ id: 'q', amount: 20000, date: '2026-09-07', note: '', txId: null }] })],
        });
        const before = await totals(page);
        await open(page);
        await page.locator('#held-how-counted').check();
        await page.locator('#held-move-account').selectOption('gtb');
        await confirmForm(page, '#held-move-form');
        await expect(page.locator('.held-card-balance')).toHaveText('₦100,000.00 left');
        expect(await totals(page)).toMatchObject({ bank: before.bank, netWorth: before.netWorth, held: [100000] });
    });

    test('is only offered on money you owe', async ({ page }) => {
        await openApp(page, { transactions: [], debts: [debt({ kind: 'owedToMe' })] });
        await goToTab(page, 'debts');
        await expect(page.locator('.held-move-link')).toHaveCount(0);
    });
});

test('what Claude is told keeps their money apart from yours', async ({ page }) => {
    await openApp(page, RICH_STATE);
    const text = await page.evaluate(() => window.steadyOnline.financeSnapshot());
    expect(text).toContain('not mine to spend');
});
