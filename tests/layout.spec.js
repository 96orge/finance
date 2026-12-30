import { test, expect } from '@playwright/test';
import { openApp, RICH_STATE } from './helpers.js';

const VIEWS = ['dashboard', 'transactions', 'income', 'debts', 'held', 'goals', 'investments', 'networth', 'categories', 'learn', 'settings', 'more'];

// Runs in the page. Returns the outermost elements whose right edge passes the screen edge,
// ignoring anything inside a container that deliberately clips or scrolls sideways.
function findOverflow(view) {
    const limit = document.documentElement.clientWidth + 1;
    const root = document.getElementById(`view-${view}`);
    const describe = (el) =>
        el.tagName.toLowerCase() + (el.id ? `#${el.id}` : '') + [...el.classList].map((c) => `.${c}`).join('');

    const main = document.querySelector('.main-content');
    if (main.getBoundingClientRect().right > limit) {
        return [`.main-content is ${Math.round(main.getBoundingClientRect().width)}px wide`];
    }

    const offenders = new Set();
    for (const el of root.querySelectorAll('*')) {
        const box = el.getBoundingClientRect();
        if (!box.width || box.right <= limit) continue;
        let skip = false;
        for (let a = el.parentElement; a && a !== root; a = a.parentElement) {
            // Already reported via an ancestor, or inside a container that clips/scrolls sideways.
            if (offenders.has(a) || getComputedStyle(a).overflowX !== 'visible') { skip = true; break; }
        }
        if (!skip) offenders.add(el);
    }
    return [...offenders].map((el) => `${describe(el)} ends at ${Math.round(el.getBoundingClientRect().right)}px`);
}

test.describe('phone layout', () => {
    test.skip(({ isMobile }) => !isMobile, 'phone-width checks');

    for (const width of [360, 412]) {
        test(`nothing spills past the right edge of a ${width}px screen`, async ({ page }) => {
            test.slow(); // measures every element on every page
            await page.setViewportSize({ width, height: 900 });
            await openApp(page, RICH_STATE);
            for (const view of VIEWS) {
                await page.evaluate((v) => switchToTab(v), view);
                // Open collapsed sections so their contents get measured too.
                await page.evaluate(() => document.querySelectorAll('details').forEach((d) => { d.open = true; }));
                expect(await page.evaluate(findOverflow, view), `"${view}" at ${width}px`).toEqual([]);
            }
        });
    }
});

test.describe('bottom bar', () => {
    test.skip(({ isMobile }) => !isMobile, 'the bottom bar only shows on phones');

    test('has Home, Budgets, Add, Ask AI and More, with nothing floating over the page', async ({ page }) => {
        await openApp(page, RICH_STATE);
        const bar = page.locator('.mobile-bottom-nav');
        await expect(bar.locator('.mobile-nav-btn span')).toHaveText(['Home', 'Budgets', 'Ask AI', 'More']);
        await expect(bar.locator('.mobile-nav-btn[data-tab="dashboard"] i')).toHaveClass(/fa-money-bill-wave/);
        await expect(bar.locator('[data-tab="more"] svg.more-icon')).toBeVisible();
        await expect(page.locator('.mobile-fab')).toHaveCount(0);

        // "Add" sits in the bar itself and opens Add transaction.
        const add = bar.locator('#mobile-add-tx-btn');
        await expect(add).toHaveAccessibleName('Add transaction');
        await add.click();
        await expect(page.locator('#transaction-modal')).toHaveClass(/active/);
        await expect(page.locator('#btn-delete-tx')).toBeHidden();
        await page.locator('#btn-cancel-tx').click();

        // The AI assistant has the old Budgets spot.
        await bar.locator('[data-tab="assistant"]').click();
        await expect(page.locator('#view-assistant')).toHaveClass(/\bactive\b/);
        await expect(page.locator('#page-title')).toHaveText('Assistant');

        // Budgets is in the bar; Transactions is a link at the top right of Home only.
        await bar.locator('[data-tab="categories"]').click();
        await expect(page.locator('#view-categories')).toHaveClass(/\bactive\b/);
        const txLink = page.locator('.mobile-top-bar .topbar-link');
        await expect(txLink).toBeHidden();
        await bar.locator('[data-tab="dashboard"]').click();
        await expect(txLink).toBeVisible();
        await txLink.click();
        await expect(page.locator('#view-transactions')).toHaveClass(/\bactive\b/);
        await expect(txLink).toBeHidden();
    });
});
