import { test, expect } from '@playwright/test';
import { openApp, goToTab, trackPageErrors, trackExternalRequests, RICH_STATE, EMPTY_STATE } from './helpers.js';

const SECTIONS = {
    dashboard: 'Home',
    assistant: 'Assistant',
    transactions: 'Transactions',
    income: 'Income & Recurring',
    debts: 'Debts & Lending',
    held: "Money I'm Holding",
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
        test.slow(); // tours all twelve sections through the real menus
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
        held: ['#btn-add-held-person'],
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
    // Pages already in the bottom bar are not repeated under More; Transactions moved here
    // (and to the top of Home) when Budgets took its place in the bar.
    await expect(page.locator('#view-more [data-tab="assistant"]')).toHaveCount(0);
    await expect(page.locator('#view-more [data-tab="categories"]')).toHaveCount(0);
    await page.locator('#view-more [data-tab="transactions"]').click();
    await expect(page.locator('#page-title')).toHaveText('Transactions');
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

test('budgets: one compact list with each budget on its row, edited in one sheet', async ({ page }) => {
    await openApp(page, RICH_STATE);
    await goToTab(page, 'categories');
    const naira = (n) => '₦' + n.toLocaleString('en-US', { minimumFractionDigits: 2 });
    const spent = (id) => RICH_STATE.transactions
        .filter((t) => t.type === 'expense' && t.categoryId === id && t.date.startsWith('2026-09'))
        .reduce((s, t) => s + t.amount, 0);

    // One filled button on the page.
    await expect(page.locator('#view-categories .btn-primary')).toHaveCount(1);

    // Each budgeted category shows this month's spend against its limit, fullest first.
    const food = page.locator('.cat-row[data-cat-id="cat-food"]');
    await expect(food.locator('.cat-amount')).toHaveText(naira(spent('cat-food')));
    await expect(food).toContainText(`of ${naira(60000)}`);
    const ids = await page.locator('.cat-row').evaluateAll((rows) => rows.map((r) => r.dataset.catId));
    const budgeted = ids.filter((id) => RICH_STATE.budgets[id]);
    expect(ids.slice(0, budgeted.length)).toEqual(budgeted);

    // The summary adds up the budgets.
    const total = 60000 + 10000;
    await expect(page.locator('#budget-overview')).toContainText(`of ${naira(total)} across 2 budgets`);

    // Tap a row: one sheet sets the limit and need/want; clearing the limit removes the budget.
    await food.click();
    await expect(page.locator('#cat-modal-title')).toHaveText('Edit category');
    await expect(page.locator('#cat-limit')).toHaveValue('60000');
    await page.locator('#cat-limit').fill('75000');
    await page.locator('label[for="cat-priority-want"]').click();
    await page.locator('#btn-save-cat').click();
    await expect(food).toContainText(`of ${naira(75000)}`);
    await expect(food.locator('.cat-tag')).toHaveText('Want');
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('96orge_budget_state')).budgets['cat-food'])).toBe(75000);

    await food.click();
    await page.locator('#cat-limit').fill('');
    await page.locator('#btn-save-cat').click();
    await expect(food).toContainText('No budget');

    // The Wants cap lives in the summary.
    await page.locator('#btn-edit-wants-cap').click();
    await page.locator('#wants-cap-input').fill('20000');
    await page.locator('#wants-cap-form .btn-primary').click();
    await expect(page.locator('.budget-overview-wants')).toContainText(`of ${naira(20000)}`);

    // Income categories have no budgets; a new category starts on the chosen type.
    await page.locator('[data-cat-type="income"]').click();
    await expect(page.locator('.cat-row .cat-tag')).toHaveCount(0);
    await page.locator('#btn-create-category').click();
    await expect(page.locator('#cat-type-income')).toBeChecked();
    await expect(page.locator('#cat-limit-group')).toBeHidden();
});

test('categories: Personal Care and friends exist, and icons are picked from a grid of real icons', async ({ page }) => {
    // An existing user with a self-made "Personal Care" on the old shopping icon.
    await openApp(page, {
        transactions: [], settings: {},
        categories: [
            { id: 'cat-food', name: 'Food & Dining', type: 'expense', color: '#f59e0b', icon: 'fa-solid fa-utensils', priority: 'need' },
            { id: 'cat-mine', name: 'Personal Care', type: 'expense', color: '#8b5cf6', icon: 'fa-solid fa-cart-shopping', priority: 'need' },
        ],
    });
    const cats = await page.evaluate(() => state.categories.map((c) => [c.name, c.icon]));
    // New categories are added once; the user's own Personal Care is kept (no duplicate) and gets the new icon.
    expect(cats.filter(([n]) => n === 'Personal Care')).toEqual([['Personal Care', 'fa-solid fa-spa']]);
    for (const name of ['Shopping & Clothing', 'Family & Dependents', 'Giving & Donations', 'Business & Sales']) {
        expect(cats.map(([n]) => n)).toContain(name);
    }

    // A deleted new category stays deleted after a reload.
    await page.evaluate(() => { state.categories = state.categories.filter((c) => c.id !== 'cat-giving'); saveData(); });
    await page.reload();
    expect(await page.evaluate(() => state.categories.some((c) => c.id === 'cat-giving'))).toBe(false);

    // Editing shows the current icon selected in the grid; picking another saves it.
    await goToTab(page, 'categories');
    await page.locator('.cat-row[data-cat-id="cat-mine"]').click();
    const picker = page.locator('#cat-icon');
    await expect(picker.locator('i.fa-spa')).toBeVisible();
    await expect(picker.locator('input:checked')).toHaveValue('fa-solid fa-spa');
    await picker.getByTitle('Hair & grooming').click();
    await page.locator('#btn-save-cat').click();
    expect(await page.evaluate(() => state.categories.find((c) => c.id === 'cat-mine').icon)).toBe('fa-solid fa-scissors');
});

test('categories: colors are picked from swatches, with any other color one tap away', async ({ page }) => {
    await openApp(page, RICH_STATE);
    await goToTab(page, 'categories');
    await page.locator('.cat-row[data-cat-id="cat-food"]').click();
    const swatches = page.locator('#cat-color-swatches');
    // The current color is selected, and previews on the chosen icon.
    await expect(swatches.locator('input:checked')).toHaveValue('#f59e0b');
    await expect(page.locator('#cat-icon')).toHaveAttribute('style', /--pick:\s*#f59e0b/);

    await swatches.getByTitle('Teal').click();
    await expect(page.locator('#cat-icon')).toHaveAttribute('style', /--pick:\s*#14b8a6/);
    await page.locator('#btn-save-cat').click();
    expect(await page.evaluate(() => state.categories.find((c) => c.id === 'cat-food').color)).toBe('#14b8a6');

    // A color that isn't a swatch shows on the "any other color" button instead.
    await page.locator('.cat-row[data-cat-id="cat-food"]').click();
    await page.locator('#cat-color').evaluate((el) => { el.value = '#123456'; el.dispatchEvent(new Event('input', { bubbles: true })); });
    await expect(swatches.locator('input:checked')).toHaveCount(0);
    await expect(swatches.locator('.color-swatch-custom')).toHaveClass(/is-selected/);
    await page.locator('#btn-save-cat').click();
    expect(await page.evaluate(() => state.categories.find((c) => c.id === 'cat-food').color)).toBe('#123456');
});

test('categories say what goes in them, and adding a transaction suggests one from the title', async ({ page }) => {
    await openApp(page, RICH_STATE);

    // The Budgets list shows examples under each category.
    await goToTab(page, 'categories');
    await expect(page.locator('.cat-row[data-cat-id="cat-personal-care"] .cat-examples')).toContainText('Barber');

    // Adding by hand: the title picks the category, and the hint says what it covers.
    await page.evaluate(() => openTxModal());
    const hint = page.locator('#tx-category-hint');
    await page.locator('#tx-title').fill('Barber shop haircut');
    await expect(page.locator('#tx-category')).toHaveValue('cat-personal-care');
    await expect(hint).toContainText('Suggested from the title');
    await expect(hint).toContainText('Personal Care covers: Barber');
    await page.locator('#tx-title').fill('Car repairs at mechanic');
    await expect(page.locator('#tx-category')).toHaveValue('cat-transport');

    // Once the user picks a category, typing no longer changes it.
    await page.locator('#tx-category').selectOption('cat-misc');
    await expect(hint).not.toContainText('Suggested');
    await page.locator('#tx-title').fill('Barber');
    await expect(page.locator('#tx-category')).toHaveValue('cat-misc');
    await page.evaluate(() => closeTxModal());

    // Your own wording for a category is saved, and used for suggestions.
    await page.locator('.cat-row[data-cat-id="cat-entertainment"]').click();
    await page.locator('#cat-examples').fill('Gym, sportswear');
    await page.locator('#btn-save-cat').click();
    await expect(page.locator('.cat-row[data-cat-id="cat-entertainment"] .cat-examples')).toHaveText('Gym, sportswear');
    await page.evaluate(() => openTxModal());
    await page.locator('#tx-title').fill('Gym membership');
    await expect(page.locator('#tx-category')).toHaveValue('cat-entertainment');
});

test('Travel & Lodging is added once, and lodging or trips are suggested into the right category', async ({ page }) => {
    // An existing user who already got the earlier new categories.
    await openApp(page, { transactions: [], settings: { addedCategoriesV2: true } });
    expect(await page.evaluate(() => state.categories.filter((c) => c.name === 'Travel & Lodging').length)).toBe(1);

    await page.evaluate(() => openTxModal());
    const pick = async (title) => { await page.locator('#tx-title').fill(title); return page.locator('#tx-category').inputValue(); };
    expect(await pick('Lodging after the program')).toBe('cat-travel');
    expect(await pick('Hotel in Abuja')).toBe('cat-travel');
    expect(await pick('Business trip to Lagos')).toBe('cat-travel');
    expect(await pick('Educational trip to Ibadan')).toBe('cat-career');
    expect(await pick('Bus to work')).toBe('cat-transport');
});
