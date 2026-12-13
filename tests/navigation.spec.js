import { test, expect } from '@playwright/test';
import { openApp, goToTab, trackPageErrors, trackExternalRequests, RICH_STATE, EMPTY_STATE } from './helpers.js';

const SECTIONS = {
    dashboard: 'Home',
    assistant: 'Assistant',
    transactions: 'Transactions',
    income: 'Income & Recurring',
    debts: 'Debts & Lending',
    goals: 'Goals',
    investments: 'Investments',
    networth: 'Net Worth',
    categories: 'Budgets & Categories',
    learn: 'Learn',
    settings: 'Data & Backup',
};

const STARTING_POINTS = [
    ['with a busy account', RICH_STATE],
    ['on first visit (sample data)', null],
    ['after "Clear All Data"', EMPTY_STATE],
];

for (const [label, state] of STARTING_POINTS) {
    test(`every section opens without script errors or outside requests ${label}`, async ({ page, baseURL }) => {
        test.slow(); // tours all eleven sections through the real menus
        const errors = trackPageErrors(page);
        const external = trackExternalRequests(page, baseURL);
        await openApp(page, state);
        for (const [tab, title] of Object.entries(SECTIONS)) {
            await goToTab(page, tab);
            await expect(page.locator('#page-title')).toHaveText(title);
        }
        expect(errors).toEqual([]);
        expect(external, 'requests to other servers').toEqual([]);
    });
}

test('each section offers its "add" button even when empty', async ({ page }) => {
    await openApp(page, EMPTY_STATE);
    const addButtons = {
        income: ['#btn-add-income-source', '#btn-add-recurring-expense', '#btn-add-quick-add'],
        debts: ['#btn-add-debt'],
        goals: ['#btn-add-goal'],
        investments: ['#btn-add-holding'],
        networth: ['#btn-add-account', '#btn-transfer-funds'],
    };
    for (const [tab, buttons] of Object.entries(addButtons)) {
        await goToTab(page, tab);
        for (const selector of buttons) await expect(page.locator(selector)).toBeVisible();
    }
});

test('the month filter only appears on the dashboard', async ({ page }) => {
    await openApp(page, RICH_STATE);
    const filter = page.locator('#dashboard-month-filter-container');
    await expect(filter).toBeVisible();
    await goToTab(page, 'transactions');
    await expect(filter).toBeHidden();
    await goToTab(page, 'dashboard');
    await expect(filter).toBeVisible();
});

test('settled debts and reached goals start collapsed', async ({ page }) => {
    await openApp(page, RICH_STATE);

    // Only the direct <details> children are the collapsible groups — each card also has its own
    // <details> for payment/contribution history.
    await goToTab(page, 'debts');
    const settled = page.locator('#debts-list > details');
    await expect(settled.locator(':scope > summary')).toContainText('Settled');
    await expect(settled.locator('.debt-card')).toBeHidden();
    await settled.locator(':scope > summary').click();
    await expect(settled.locator('.debt-card')).toBeVisible();

    await goToTab(page, 'goals');
    const reached = page.locator('#goals-list > details');
    await expect(reached.locator(':scope > summary')).toContainText('Reached');
    await expect(reached.locator('.goal-card')).toBeHidden();
});

test('the dashboard leads with safe-to-spend and keeps the rest in "More insights"', async ({ page }) => {
    await openApp(page, RICH_STATE);
    await expect(page.locator('.hero-label')).toBeVisible();
    await expect(page.locator('.hero-value')).toContainText('₦');
    const insights = page.locator('#dashboard-insights');
    await expect(insights).not.toHaveAttribute('open', '');
    await expect(page.locator('#categoryDonutChart')).toBeHidden();
    await insights.locator('summary').click();
    await expect(page.locator('#categoryDonutChart')).toBeVisible();
    // The choice is remembered on the next visit.
    await page.reload();
    await expect(page.locator('#dashboard-insights')).toHaveAttribute('open', '');
});

test('phones have one menu: the bottom bar, with everything else grouped under More', async ({ page }) => {
    test.skip(page.viewportSize().width > 768, 'phone layout only');
    await openApp(page, RICH_STATE);
    await expect(page.locator('#mobile-menu-btn')).toHaveCount(0);
    await page.locator('.mobile-bottom-nav [data-tab="more"]').click();
    await expect(page.locator('#view-more .more-group-label')).toHaveText(['Plan', 'Help', 'App', 'Theme']);
    // Pages already in the bottom bar are not repeated under More; Budgets moved here.
    await expect(page.locator('#view-more [data-tab="assistant"]')).toHaveCount(0);
    await page.locator('#view-more [data-tab="categories"]').click();
    await expect(page.locator('#page-title')).toHaveText('Budgets & Categories');
});

test('"Add Transaction" is the main button only where adding a transaction is the main job', async ({ page }) => {
    test.skip(page.viewportSize().width <= 768, 'the header button is desktop only');
    await openApp(page, RICH_STATE);
    const add = page.locator('#open-add-transaction-modal');
    await expect(add).toHaveClass(/btn-primary/);
    await goToTab(page, 'goals');
    await expect(add).toHaveClass(/btn-outline/);
    await expect(page.locator('#view-goals .btn-primary')).toHaveCount(1);
});

test('transactions: grouped by month with In / Out totals, filtered by chips, edited by tapping a row', async ({ page }) => {
    await openApp(page, RICH_STATE);
    await goToTab(page, 'transactions');
    const groups = page.locator('#transactions-list .tx-group');
    const rows = page.locator('#transactions-list .tx-row');
    const total = await rows.count();
    expect(total).toBe(RICH_STATE.transactions.length);

    // Each month card lists its own money in and out, newest month first.
    const first = groups.first();
    await expect(first.locator('h2')).toHaveText('September 2026');
    const sept = RICH_STATE.transactions.filter((t) => t.date.startsWith('2026-09'));
    const sum = (type) => sept.filter((t) => t.type === type).reduce((s, t) => s + t.amount, 0);
    const naira = (n) => '₦' + n.toLocaleString('en-US', { minimumFractionDigits: 2 });
    await expect(first.locator('.tx-group-totals')).toContainText(`In ${naira(sum('income'))}`);
    await expect(first.locator('.tx-group-totals')).toContainText(`Out ${naira(sum('expense'))}`);

    // Chips narrow the list to money in or money out.
    await page.locator('[data-type-filter="income"]').click();
    await expect(rows).toHaveCount(RICH_STATE.transactions.filter((t) => t.type === 'income').length);
    await expect(page.locator('#transactions-list .tx-amount.tx-out')).toHaveCount(0);
    await page.locator('[data-type-filter="all"]').click();
    await expect(rows).toHaveCount(total);

    // Less-used filters wait behind the filter button; a dot shows when one is on.
    await expect(page.locator('#filter-category')).toBeHidden();
    await page.locator('#tx-filter-toggle').click();
    await page.locator('#filter-sort').selectOption('amount-desc');
    await expect(groups).toHaveCount(1);
    await expect(page.locator('#tx-filter-dot')).toBeVisible();
    await page.locator('#btn-clear-filters').click();
    await expect(page.locator('#tx-filter-dot')).toBeHidden();

    // Tap a row to edit it; delete lives in the edit sheet, behind a confirmation.
    await page.locator('.tx-row[data-tx-id="tx-netflix"]').click();
    await expect(page.locator('#transaction-modal')).toHaveClass(/active/);
    await expect(page.locator('#tx-title')).toHaveValue('Netflix');
    await page.locator('#btn-delete-tx').click();
    await page.locator('#btn-confirm-modal-ok').click();
    await expect(page.locator('#transaction-modal')).not.toHaveClass(/active/);
    await expect(page.locator('.tx-row[data-tx-id="tx-netflix"]')).toHaveCount(0);
    await expect(rows).toHaveCount(total - 1);
});
