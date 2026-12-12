import { test, expect } from '@playwright/test';
import { openApp, RICH_STATE } from './helpers.js';

const VIEWS = ['dashboard', 'transactions', 'income', 'debts', 'goals', 'investments', 'networth', 'categories', 'learn', 'settings', 'more'];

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

test.describe('floating + button', () => {
    test.skip(({ isMobile }) => !isMobile, 'the + button only shows on phones');

    test('never sits over a button or field, and comes back when the spot is clear', async ({ page }) => {
        test.slow(); // scrolls through a long page in small steps
        await page.setViewportSize({ width: 360, height: 740 });
        await openApp(page, RICH_STATE);
        await page.evaluate(() => switchToTab('settings'));

        const fab = page.locator('#mobile-add-tx-btn');
        const seen = { hidden: false, shown: false };
        const end = await page.evaluate(() => document.documentElement.scrollHeight - innerHeight);
        for (let y = 0; y <= end + 80; y += 60) {
            // Chromium can deliver the scroll event a few frames late on a busy machine, so wait
            // for it (or a short timeout when the page is already at the end), then one more frame.
            await page.evaluate((top) => new Promise((r) => {
                const done = () => requestAnimationFrame(() => requestAnimationFrame(r));
                const timer = setTimeout(done, 150);
                addEventListener('scroll', () => { clearTimeout(timer); done(); }, { once: true });
                window.scrollTo(0, top);
            }), y);
            const state = await page.evaluate(() => {
                const fab = document.getElementById('mobile-add-tx-btn');
                const hidden = fab.classList.contains('fab-out-of-way');
                // The button's centre and the corners of its square.
                const [l, t, w, h] = [fab.offsetLeft, fab.offsetTop, fab.offsetWidth, fab.offsetHeight];
                const points = [[l + w / 2, t + h / 2], [l + 1, t + 1], [l + w - 1, t + 1], [l + 1, t + h - 1], [l + w - 1, t + h - 1]];
                const under = points.flatMap(([x, y]) => document.elementsFromPoint(x, y))
                    .find((el) => el !== fab && !fab.contains(el) && el.closest('.main-content .btn, .main-content button, .main-content input, .main-content select, .main-content textarea'));
                return { hidden, under: under ? (under.id || under.className || under.tagName) : null };
            });
            if (state.hidden) seen.hidden = true;
            else {
                seen.shown = true;
                expect(state.under, `+ button over a control at scroll ${y}`).toBeNull();
            }
        }
        expect(seen.hidden, 'the + button moved aside at least once').toBe(true);
        expect(seen.shown, 'the + button showed at least once').toBe(true);

        // Back at the top it shows again and still opens Add transaction.
        await page.evaluate(() => window.scrollTo(0, 0));
        await expect(fab).not.toHaveClass(/fab-out-of-way/);
        await fab.click();
        await expect(page.locator('#transaction-modal')).toHaveClass(/active/);
    });
});
