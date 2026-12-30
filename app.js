// --- Application State ---
let state = {
    transactions: [],
    categories: [],
    budgets: {},        // Maps categoryId to monthly limit amount
    incomeSources: [],  // Recurring income (salary, NYSC allowance, ...)
    recurringExpenses: [], // Recurring bills (rent, DSTV, data, ...)
    quickAdds: [],      // One-tap transaction templates (transport, data, ...)
    debts: [],          // Money owed / owed to you, paid down incrementally
    held: [],           // Other people's money kept in your accounts, per person (see "Money I'm holding")
    goals: [],          // Savings goals / sinking funds
    investments: { holdings: [], activity: [] }, // Stock/investment portfolio
    accounts: [],       // Cash accounts (bank / cash / mobile money)
    transfers: [],      // Money moved between two cash accounts (excluded from income/expense totals)
    reviews: [],        // Monthly review reflection notes
    netWorthHistory: [], // [{ month:'YYYY-MM', value }] monthly net-worth snapshots
    settings: {}        // App-wide preferences (wantsMonthlyCap, usdRate, ...)
};

const DEFAULT_SETTINGS = {
    wantsMonthlyCap: null,   // ₦ ceiling for 'want' spending each month; null = off
    usdRate: null,           // ₦ per US$1 for valuing USD holdings; null = not set
    activityDays: [],        // ISO date strings the user logged something on (streak)
    primaryAccountId: null,  // default account for the transaction/account pickers
    remindersDismissed: null, // ISO date the reminders banner was last dismissed
    theme: 'system'          // 'system' | 'light' | 'dark'
};

// --- Theme ---
const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

function applyTheme() {
    const t = state.settings.theme;
    const root = document.documentElement;
    root.classList.add('theme-switching');
    if (t === 'light' || t === 'dark') root.setAttribute('data-theme', t);
    else root.removeAttribute('data-theme');
    document.querySelectorAll('[data-theme-choice]').forEach(btn => {
        btn.setAttribute('aria-pressed', String(btn.dataset.themeChoice === (t || 'system')));
    });
    const effective = (t === 'light' || t === 'dark') ? t : (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark');
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) metaTheme.setAttribute('content', '#6B4226' /* Saddle top bar, both themes */);
    requestAnimationFrame(() => requestAnimationFrame(() => root.classList.remove('theme-switching')));
}

window.setTheme = function(choice) {
    state.settings.theme = choice;
    saveData();
    applyTheme();
    updateDashboard(); // re-theme the charts
};

document.querySelectorAll('[data-theme-choice]').forEach(btn => {
    btn.addEventListener('click', () => window.setTheme(btn.dataset.themeChoice));
});

// Read the resolved theme colours from CSS custom properties for Chart.js.
function chartTheme() {
    const cs = getComputedStyle(document.documentElement);
    return {
        text: cs.getPropertyValue('--text-secondary').trim() || '#DCCDB8',
        strong: cs.getPropertyValue('--text-primary').trim() || '#F5EFE4',
        grid: cs.getPropertyValue('--tint-2').trim() || 'rgba(245,239,228,0.07)',
        surface: cs.getPropertyValue('--bg-secondary').trim() || '#4F3D29',
        success: cs.getPropertyValue('--color-success').trim() || '#4CC38A',
        danger: cs.getPropertyValue('--color-danger').trim() || '#F59A88'
    };
}

// Copy title -> aria-label on icon-only buttons so screen readers announce them.
function labelIconButtons(root) {
    (root || document).querySelectorAll('button[title]:not([aria-label])').forEach(b => {
        if (!b.textContent.trim()) b.setAttribute('aria-label', b.getAttribute('title'));
    });
}

// Chart.js global instances
// Dashboard attention list: show at most three at once so it stays scannable.
const ATTENTION_SHOWN = 3;
let categoryChartInstance = null;
let trendChartInstance = null;

// --- Default Base Categories ---
// `priority` marks a category as an essential 'need' or a discretionary 'want'
// (ignored for income categories).
const DEFAULT_CATEGORIES = [
    // Expense Categories
    { id: 'cat-housing', name: 'Housing & Rent', type: 'expense', color: '#3b82f6', icon: 'fa-solid fa-house', priority: 'need' },
    { id: 'cat-food', name: 'Food & Dining', type: 'expense', color: '#f59e0b', icon: 'fa-solid fa-utensils', priority: 'need' },
    { id: 'cat-transport', name: 'Transportation', type: 'expense', color: '#8b5cf6', icon: 'fa-solid fa-car', priority: 'need' },
    { id: 'cat-entertainment', name: 'Entertainment', type: 'expense', color: '#f43f5e', icon: 'fa-solid fa-gamepad', priority: 'want' },
    { id: 'cat-utilities', name: 'Utilities', type: 'expense', color: '#06b6d4', icon: 'fa-solid fa-bolt', priority: 'need' },
    { id: 'cat-healthcare', name: 'Healthcare', type: 'expense', color: '#10b981', icon: 'fa-solid fa-heart-pulse', priority: 'need' },
    { id: 'cat-career', name: 'Career & Certifications', type: 'expense', color: '#0ea5e9', icon: 'fa-solid fa-graduation-cap', priority: 'need' },
    { id: 'cat-debt', name: 'Debt Repayment', type: 'expense', color: '#ef4444', icon: 'fa-solid fa-hand-holding-dollar', priority: 'need' },
    { id: 'cat-savings', name: 'Savings', type: 'expense', color: '#8b5cf6', icon: 'fa-solid fa-piggy-bank', priority: 'need' },
    { id: 'cat-invest', name: 'Investing', type: 'expense', color: '#6366f1', icon: 'fa-solid fa-arrow-trend-up', priority: 'need' },
    { id: 'cat-personal-care', name: 'Personal Care', type: 'expense', color: '#d946ef', icon: 'fa-solid fa-spa', priority: 'need' },
    { id: 'cat-shopping', name: 'Shopping & Clothing', type: 'expense', color: '#f97316', icon: 'fa-solid fa-shirt', priority: 'want' },
    { id: 'cat-family', name: 'Family & Dependents', type: 'expense', color: '#14b8a6', icon: 'fa-solid fa-people-roof', priority: 'need' },
    { id: 'cat-giving', name: 'Giving & Donations', type: 'expense', color: '#e11d48', icon: 'fa-solid fa-hand-holding-heart', priority: 'want' },
    { id: 'cat-travel', name: 'Travel & Lodging', type: 'expense', color: '#0ea5e9', icon: 'fa-solid fa-suitcase-rolling', priority: 'need' },
    { id: 'cat-misc', name: 'Miscellaneous', type: 'expense', color: '#64748b', icon: 'fa-solid fa-circle-nodes', priority: 'want' },
    // Income Categories
    { id: 'cat-salary', name: 'Salary', type: 'income', color: '#10b981', icon: 'fa-solid fa-briefcase', priority: 'need' },
    { id: 'cat-allowance', name: 'Allowance / Stipend', type: 'income', color: '#22c55e', icon: 'fa-solid fa-hand-holding-dollar', priority: 'need' },
    { id: 'cat-freelance', name: 'Freelance & Projects', type: 'income', color: '#14b8a6', icon: 'fa-solid fa-laptop-code', priority: 'need' },
    { id: 'cat-investments', name: 'Investments', type: 'income', color: '#6366f1', icon: 'fa-solid fa-piggy-bank', priority: 'need' },
    { id: 'cat-business', name: 'Business & Sales', type: 'income', color: '#f59e0b', icon: 'fa-solid fa-store', priority: 'need' },
    { id: 'cat-gift', name: 'Gifts & Others', type: 'income', color: '#ec4899', icon: 'fa-solid fa-gift', priority: 'need' }
];

// Categories that a returning user's saved data probably lacks but the app now
// relies on. Keyed by id so migrateState can add any that are missing.
const CATEGORIES_BY_ID = Object.fromEntries(DEFAULT_CATEGORIES.map(c => [c.id, c]));

// What usually goes in each built-in category, shown on the Budgets list and
// when adding a transaction, and used to suggest a category from the title.
// A user's own wording (cat.examples) wins over these.
const CATEGORY_EXAMPLES = {
    'cat-housing': 'Rent, service charge, repairs, furniture, cleaning, estate levy',
    'cat-food': 'Foodstuff, groceries, market, supermarket, lunch, eating out, snacks, food delivery',
    'cat-transport': 'Bolt, Uber, bus, keke, okada, fuel, car repairs, parking, tolls',
    'cat-entertainment': 'Cinema, outings, games, Netflix, Showmax, DSTV, concerts, hobbies',
    'cat-utilities': 'Electricity, prepaid meter, water, gas, internet, airtime, data, waste bill',
    'cat-healthcare': 'Hospital, pharmacy, drugs, lab tests, HMO, dentist, glasses',
    'cat-career': 'Courses, exams, certifications, textbooks, conferences, educational trips, your school fees',
    'cat-debt': 'Loan repayments, credit card, buy now pay later, paying back friends',
    'cat-savings': 'Emergency fund, PiggyVest, Cowrywise, ajo, esusu, target savings',
    'cat-invest': 'Stocks, mutual funds, T-bills, crypto, real estate',
    'cat-personal-care': 'Barber, salon, hair, nails, toiletries, skincare, perfume, laundry',
    'cat-shopping': 'Clothes, shoes, bags, accessories, gadgets, home items',
    'cat-family': 'Money for parents or siblings, children, kids school fees, family events',
    'cat-giving': 'Tithe, offering, charity, donations, contributions, wedding gifts',
    'cat-travel': 'Hotel, lodging, guest house, Airbnb, flights, interstate bus, trip fares, business trips',
    'cat-misc': 'Bank charges, SMS alerts, anything that fits nowhere else',
    'cat-salary': 'Monthly pay, bonus, overtime, 13th month',
    'cat-allowance': 'Stipend, upkeep, pocket money',
    'cat-freelance': 'Gigs, contracts, side projects, consulting',
    'cat-investments': 'Dividends, interest, investment returns',
    'cat-business': 'Product sales, POS business, services you sell',
    'cat-gift': 'Cash gifts, refunds, money from family'
};

function categoryExamples(cat) {
    if (!cat) return '';
    return typeof cat.examples === 'string' ? cat.examples : (CATEGORY_EXAMPLES[cat.id] || '');
}

const SUGGEST_SKIP = new Set(['and', 'the', 'for', 'your', 'from', 'that', 'fits', 'nowhere', 'else', 'anything', 'money', 'items', 'other', 'you', 'sell', 'back', 'pay']);

// Best category for a transaction title, judged by the examples: the longest
// example (phrase or word) found in the title wins. null when nothing matches.
function suggestCategory(title, type) {
    const text = ` ${String(title || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ')} `;
    if (text.trim().length < 3) return null;
    let best = null;
    let bestLen = 0;
    state.categories.filter(c => c.type === type).forEach(cat => {
        const phrases = categoryExamples(cat).toLowerCase().split(/[,;]+/).map(t => t.replace(/[^a-z0-9]+/g, ' ').trim()).filter(Boolean);
        const terms = new Set(phrases);
        phrases.forEach(p => p.split(' ').forEach(w => { if (w.length >= 3 && !SUGGEST_SKIP.has(w)) terms.add(w); }));
        terms.forEach(t => {
            // Whole words only; allow a plural "s" on the title's side.
            const singular = t.endsWith('s') ? t.slice(0, -1) : t;
            const hit = text.includes(` ${t} `) || text.includes(` ${t}s `) || text.includes(` ${singular} `);
            if (hit && t.length > bestLen) { best = cat; bestLen = t.length; }
        });
    });
    return best;
}

// Icons offered by the icon pickers: [Font Awesome class, what it stands for].
const CATEGORY_ICONS = [
    ['fa-solid fa-utensils', 'Food & dining'], ['fa-solid fa-basket-shopping', 'Groceries'], ['fa-solid fa-mug-hot', 'Drinks & snacks'],
    ['fa-solid fa-house', 'Home & rent'], ['fa-solid fa-bolt', 'Electricity & utilities'], ['fa-solid fa-wifi', 'Airtime & data'],
    ['fa-solid fa-mobile-screen', 'Phone'], ['fa-solid fa-car', 'Car'], ['fa-solid fa-bus', 'Public transport'],
    ['fa-solid fa-gas-pump', 'Fuel'], ['fa-solid fa-plane', 'Flights'], ['fa-solid fa-suitcase-rolling', 'Travel'],
    ['fa-solid fa-hotel', 'Hotel & lodging'], ['fa-solid fa-heart-pulse', 'Health'],
    ['fa-solid fa-spa', 'Personal care'], ['fa-solid fa-scissors', 'Hair & grooming'], ['fa-solid fa-pump-soap', 'Toiletries'],
    ['fa-solid fa-dumbbell', 'Fitness'], ['fa-solid fa-shirt', 'Clothing'], ['fa-solid fa-cart-shopping', 'Shopping'],
    ['fa-solid fa-gamepad', 'Games & fun'], ['fa-solid fa-tv', 'TV & streaming'], ['fa-solid fa-graduation-cap', 'Education'],
    ['fa-solid fa-book', 'Books'], ['fa-solid fa-people-roof', 'Family'], ['fa-solid fa-baby', 'Children'],
    ['fa-solid fa-paw', 'Pets'], ['fa-solid fa-hand-holding-heart', 'Giving'], ['fa-solid fa-church', 'Place of worship'],
    ['fa-solid fa-gift', 'Gifts'], ['fa-solid fa-shield-heart', 'Insurance'], ['fa-solid fa-receipt', 'Bills & fees'],
    ['fa-solid fa-hand-holding-dollar', 'Debt & loans'], ['fa-solid fa-piggy-bank', 'Savings'], ['fa-solid fa-arrow-trend-up', 'Investing'],
    ['fa-solid fa-coins', 'Money'], ['fa-solid fa-briefcase', 'Work & salary'], ['fa-solid fa-laptop-code', 'Freelance'],
    ['fa-solid fa-store', 'Business'], ['fa-solid fa-circle-nodes', 'Other']
];
const GOAL_ICONS = [
    ['fa-solid fa-bullseye', 'Target'], ['fa-solid fa-shield-halved', 'Safety net'], ['fa-solid fa-umbrella', 'Rainy day'],
    ['fa-solid fa-graduation-cap', 'Learning'], ['fa-solid fa-house', 'Home'], ['fa-solid fa-car', 'Vehicle'],
    ['fa-solid fa-plane', 'Travel'], ['fa-solid fa-laptop', 'Gadget'], ['fa-solid fa-mobile-screen', 'Phone'],
    ['fa-solid fa-ring', 'Wedding'], ['fa-solid fa-baby', 'Baby'], ['fa-solid fa-store', 'Business'],
    ['fa-solid fa-gift', 'Gift'], ['fa-solid fa-piggy-bank', 'Savings']
];

// Build a grid of icon radio buttons inside `container` (a .icon-picker).
function buildIconPicker(container, icons) {
    const name = `${container.id}-choice`;
    container.innerHTML = icons.map(([icon, label], i) => {
        const id = `${name}-${i}`;
        return `<input type="radio" name="${name}" id="${id}" value="${icon}">` +
            `<label for="${id}" title="${label}"><i class="${icon}" aria-hidden="true"></i><span class="sr-only">${label}</span></label>`;
    }).join('');
}

function getIconPicker(id) {
    const checked = document.querySelector(`#${id} input:checked`);
    return checked ? checked.value : '';
}

// Select `icon` in the picker; an icon that isn't offered (from older data) is
// added as an extra choice so editing never silently changes it.
function setIconPicker(id, icon) {
    const picker = document.getElementById(id);
    let radio = Array.from(picker.querySelectorAll('input')).find(r => r.value === icon);
    if (!radio && icon) {
        const n = picker.querySelectorAll('input').length;
        picker.insertAdjacentHTML('afterbegin',
            `<input type="radio" name="${id}-choice" id="${id}-choice-${n}" value="${icon}">` +
            `<label for="${id}-choice-${n}" title="Current icon"><i class="${icon}" aria-hidden="true"></i><span class="sr-only">Current icon</span></label>`);
        radio = picker.querySelector('input');
    }
    (radio || picker.querySelector('input')).checked = true;
}

// Ready-made colors for categories and goals: bright enough to read as icon
// colors on both the cream and the dark theme. Any other color is one tap away.
const SWATCH_COLORS = [
    ['#ef4444', 'Red'], ['#f43f5e', 'Rose'], ['#ec4899', 'Pink'], ['#d946ef', 'Magenta'],
    ['#8b5cf6', 'Violet'], ['#6366f1', 'Indigo'], ['#3b82f6', 'Blue'], ['#0ea5e9', 'Sky'],
    ['#06b6d4', 'Cyan'], ['#14b8a6', 'Teal'], ['#10b981', 'Green'],
    ['#f59e0b', 'Amber'], ['#f97316', 'Orange'], ['#a0612f', 'Rust'], ['#64748b', 'Slate']
];

// Turn `#<id>-swatches` into round color buttons in front of its "any other
// color" button, which wraps the real <input type="color" id="<id>">. The input
// stays the value everyone reads; the swatches just set it.
function initColorPicker(id) {
    const input = document.getElementById(id);
    const box = document.getElementById(`${id}-swatches`);
    box.insertAdjacentHTML('afterbegin', SWATCH_COLORS.map(([hex, label], i) =>
        `<input type="radio" name="${id}-swatch" id="${id}-swatch-${i}" value="${hex}">` +
        `<label for="${id}-swatch-${i}" class="color-swatch" style="--swatch:${hex}" title="${label}"><span class="sr-only">${label}</span></label>`
    ).join(''));
    box.addEventListener('change', (e) => {
        if (e.target.type !== 'radio') return;
        input.value = e.target.value;
        input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    input.addEventListener('input', () => syncColorPicker(id));
}

function syncColorPicker(id) {
    const input = document.getElementById(id);
    const value = input.value.toLowerCase();
    let match = false;
    document.querySelectorAll(`#${id}-swatches input[type="radio"]`).forEach(r => {
        r.checked = r.value === value;
        match = match || r.checked;
    });
    const custom = input.closest('.color-swatch-custom');
    custom.classList.toggle('is-selected', !match);
    custom.style.setProperty('--swatch', match ? '' : value);
}

function setColorPicker(id, color) {
    document.getElementById(id).value = color;
    syncColorPicker(id);
}

// Show the chosen color on the selected icon, as a preview of the result.
function tintIconPicker(id, color) {
    document.getElementById(id).style.setProperty('--pick', color);
}

// Best-guess need/want split for pre-existing custom categories, by keyword.
const WANT_KEYWORDS = ['entertainment', 'junk', 'snack', 'fun', 'game', 'gaming', 'shopping', 'subscription', 'streaming', 'eating out', 'takeout', 'fast food', 'leisure', 'hobby', 'party', 'alcohol', 'misc'];

// --- Initialization & Local Storage ---
function loadData() {
    try {
        const saved = localStorage.getItem('96orge_budget_state');
        if (saved) {
            state = JSON.parse(saved);
        } else {
            state.categories = [...DEFAULT_CATEGORIES];
            loadSampleData();
        }
    } catch (e) {
        console.error("Error loading data from local storage, resetting defaults:", e);
        state = { transactions: [], categories: [...DEFAULT_CATEGORIES], budgets: {} };
    }
    migrateState();
}

// Bring a loaded (possibly older-shape) state up to the current schema so new
// features have the arrays/fields they expect. Safe to run repeatedly.
function migrateState() {
    if (!Array.isArray(state.transactions)) state.transactions = [];
    if (!Array.isArray(state.categories) || state.categories.length === 0) state.categories = [...DEFAULT_CATEGORIES];
    if (!state.budgets || typeof state.budgets !== 'object') state.budgets = {};
    if (!Array.isArray(state.incomeSources)) state.incomeSources = [];
    if (!Array.isArray(state.recurringExpenses)) state.recurringExpenses = [];
    if (!Array.isArray(state.quickAdds)) state.quickAdds = [];
    if (!Array.isArray(state.debts)) state.debts = [];
    if (!Array.isArray(state.goals)) state.goals = [];
    if (!state.investments || typeof state.investments !== 'object') state.investments = { holdings: [], activity: [] };
    if (!Array.isArray(state.investments.holdings)) state.investments.holdings = [];
    if (!Array.isArray(state.investments.activity)) state.investments.activity = [];
    if (!Array.isArray(state.accounts)) state.accounts = [];
    if (!Array.isArray(state.transfers)) state.transfers = [];
    if (!Array.isArray(state.reviews)) state.reviews = [];
    if (!Array.isArray(state.netWorthHistory)) state.netWorthHistory = [];
    state.settings = Object.assign({}, DEFAULT_SETTINGS, state.settings || {});
    if (!Array.isArray(state.settings.activityDays)) state.settings.activityDays = [];

    // Backfill category.priority (need vs want) for pre-existing data.
    state.categories.forEach(cat => {
        if (cat.priority === 'need' || cat.priority === 'want') return;
        if (cat.type === 'income') { cat.priority = 'need'; return; }
        const known = CATEGORIES_BY_ID[cat.id];
        if (known) { cat.priority = known.priority; return; }
        const haystack = (cat.name || '').toLowerCase();
        cat.priority = WANT_KEYWORDS.some(k => haystack.includes(k)) ? 'want' : 'need';
    });

    // Ensure categories the app now depends on exist.
    ['cat-debt', 'cat-career', 'cat-allowance', 'cat-savings', 'cat-invest'].forEach(id => {
        if (!state.categories.some(c => c.id === id)) {
            state.categories.push({ ...CATEGORIES_BY_ID[id] });
        }
    });

    // Offer the categories added in Dec 2026 to existing users, once. Skip any
    // whose name the user already has, and give a self-made "Personal Care"
    // the new icon if it still uses the generic default.
    if (!state.settings.addedCategoriesV2) {
        const NEW_IDS = ['cat-personal-care', 'cat-shopping', 'cat-family', 'cat-giving', 'cat-business'];
        NEW_IDS.forEach(id => {
            const def = CATEGORIES_BY_ID[id];
            const same = state.categories.find(c => c.id === id ||
                (c.type === def.type && (c.name || '').trim().toLowerCase() === def.name.toLowerCase()));
            if (!same) state.categories.push({ ...def });
        });
        const care = state.categories.find(c => c.type === 'expense' && /personal\s*care/i.test(c.name || ''));
        if (care && care.icon === 'fa-solid fa-cart-shopping') care.icon = 'fa-solid fa-spa';
        state.settings.addedCategoriesV2 = true;
    }
    // Travel & Lodging, added later the same day; skipped if the user already
    // keeps a travel or lodging category of their own.
    if (!state.settings.addedCategoriesV3) {
        const hasOwn = state.categories.some(c => c.id === 'cat-travel' ||
            (c.type === 'expense' && /travel|lodging/i.test(c.name || '')));
        if (!hasOwn) state.categories.push({ ...CATEGORIES_BY_ID['cat-travel'] });
        state.settings.addedCategoriesV3 = true;
    }

    // Normalise other people's money.
    if (!Array.isArray(state.held)) state.held = [];
    state.held.forEach(p => {
        if (!p.name) p.name = 'Someone';
        if (!Array.isArray(p.entries)) p.entries = [];
    });

    // Normalise debt records.
    state.debts.forEach(d => {
        if (!Array.isArray(d.payments)) d.payments = [];
        if (!d.status) d.status = 'active';
        if (!d.kind) d.kind = 'iOwe';
    });

    // Normalise goal records.
    state.goals.forEach(g => {
        if (!Array.isArray(g.contributions)) g.contributions = [];
        if (typeof g.savedAmount !== 'number') {
            g.savedAmount = g.contributions.reduce((s, c) => s + (c.amount || 0), 0);
        }
        if (!g.status) g.status = g.savedAmount >= g.targetAmount ? 'reached' : 'active';
    });

    // Normalise investment holdings.
    state.investments.holdings.forEach(h => {
        if (!h.currency) h.currency = 'NGN';
        if (typeof h.units !== 'number') h.units = 0;
        if (typeof h.avgCost !== 'number') h.avgCost = 0;
        if (typeof h.currentPrice !== 'number') h.currentPrice = h.avgCost;
    });

    // Normalise cash accounts.
    state.accounts.forEach(a => {
        if (typeof a.openingBalance !== 'number') a.openingBalance = 0;
        if (!a.currency) a.currency = 'NGN';
        if (!a.type) a.type = 'bank';
        a.archived = Boolean(a.archived);
    });
    if (state.settings.primaryAccountId &&
        !state.accounts.some(a => a.id === state.settings.primaryAccountId)) {
        state.settings.primaryAccountId = null;
    }
}

// Record that the user logged something today (drives the dashboard streak).
function touchStreak() {
    const today = todayISO();
    const days = state.settings.activityDays;
    if (!days.includes(today)) days.push(today);
    // keep the list bounded
    if (days.length > 90) state.settings.activityDays = days.slice(-90);
}

function saveData() {
    localStorage.setItem('96orge_budget_state', JSON.stringify(state));
}

// Stable-ish unique id used across every record type.
function makeId(prefix) {
    return `${prefix}-${Date.now()}${Math.random().toString(36).slice(2, 6)}`;
}

// Local YYYY-MM-DD (never toISOString, which shifts by the UTC offset).
function ymd(d) {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function todayISO() {
    return ymd(new Date());
}

// Populate sample data for visually premium demo (using Naira ₦ values)
function loadSampleData() {
    const today = new Date();
    const curYear = today.getFullYear();
    const curMonth = today.getMonth();

    const dim = new Date(curYear, curMonth + 1, 0).getDate(); // days in this month
    // A date `daysAgo` before today. Normally that's a recent day; but when today
    // is early in the month it would land in the previous month and leave the
    // demo's "this month" empty — so in that case we bunch the sample rows into
    // the opening days of the month (at most ~5 days ahead of today).
    const getDateOffset = (daysAgo) => {
        const target = today.getDate() - daysAgo;
        const spread = Math.max(6, Math.min(dim - 1, today.getDate() + 4));
        const day = target >= 1 ? target : 1 + (daysAgo * 5) % spread;
        return ymd(new Date(curYear, curMonth, Math.min(day, dim)));
    };

    // Budgets
    state.budgets = {
        'cat-food': 120000,
        'cat-entertainment': 60000,
        'cat-transport': 45000,
        'cat-housing': 350000
    };

    // Transactions
    state.transactions = [
        // Current Month Incomes
        { id: 'tx-s1', title: 'Monthly Salary Paycheck', type: 'income', amount: 850000, categoryId: 'cat-salary', date: getDateOffset(1), notes: 'Principal job salary transfer' },
        { id: 'tx-s2', title: 'Freelance Design Consultation', type: 'income', amount: 150000, categoryId: 'cat-freelance', date: getDateOffset(4), notes: 'Landing page branding work' },
        { id: 'tx-s3', title: 'Investment Dividends', type: 'income', amount: 25000, categoryId: 'cat-investments', date: getDateOffset(15), notes: 'Local portfolio dividends' },
        // Current Month Expenses
        { id: 'tx-e1', title: 'Monthly Rent Payment', type: 'expense', amount: 300000, categoryId: 'cat-housing', date: getDateOffset(5), notes: 'Apartment rent transfer' },
        { id: 'tx-e2', title: 'Groceries (Spar)', type: 'expense', amount: 48500, categoryId: 'cat-food', date: getDateOffset(2), notes: 'Bi-weekly food supplies' },
        { id: 'tx-e3', title: 'Fuel Topup', type: 'expense', amount: 18000, categoryId: 'cat-transport', date: getDateOffset(3), notes: 'Car fueling' },
        { id: 'tx-e4', title: 'DSTV Subscription', type: 'expense', amount: 24500, categoryId: 'cat-entertainment', date: getDateOffset(6), notes: 'Premium package renewal' },
        { id: 'tx-e5', title: 'Electric Tariff Token', type: 'expense', amount: 20000, categoryId: 'cat-utilities', date: getDateOffset(10), notes: 'Prepaid meter recharge' },
        { id: 'tx-e6', title: 'Restaurant Outing', type: 'expense', amount: 32000, categoryId: 'cat-food', date: getDateOffset(7), notes: 'Dinner with family' },
        { id: 'tx-e7', title: 'Prescription Drugs', type: 'expense', amount: 12500, categoryId: 'cat-healthcare', date: getDateOffset(14), notes: 'Pharmacy receipt' },
        { id: 'tx-e8', title: 'Ride Hailing Trip', type: 'expense', amount: 6500, categoryId: 'cat-transport', date: getDateOffset(8), notes: 'Trip to office' },
        { id: 'tx-e9', title: 'Cinema Tickets & Snacks', type: 'expense', amount: 14000, categoryId: 'cat-entertainment', date: getDateOffset(12), notes: 'Weekend movie outing' },

        // Previous Month Incomes
        { id: 'tx-p-s1', title: 'Monthly Salary Paycheck', type: 'income', amount: 850000, categoryId: 'cat-salary', date: ymd(new Date(curYear, curMonth - 1, 1)), notes: 'Salary transfer' },
        { id: 'tx-p-s2', title: 'Web App Feature Project', type: 'income', amount: 220000, categoryId: 'cat-freelance', date: ymd(new Date(curYear, curMonth - 1, 10)), notes: '' },
        // Previous Month Expenses
        { id: 'tx-p-e1', title: 'Monthly Rent Payment', type: 'expense', amount: 300000, categoryId: 'cat-housing', date: ymd(new Date(curYear, curMonth - 1, 5)), notes: '' },
        { id: 'tx-p-e2', title: 'Supermarket Outing', type: 'expense', amount: 55000, categoryId: 'cat-food', date: ymd(new Date(curYear, curMonth - 1, 7)), notes: '' },
        { id: 'tx-p-e3', title: 'Concert Ticket', type: 'expense', amount: 30000, categoryId: 'cat-entertainment', date: ymd(new Date(curYear, curMonth - 1, 18)), notes: '' },
        { id: 'tx-p-e4', title: 'Utility Token Recharge', type: 'expense', amount: 25000, categoryId: 'cat-utilities', date: ymd(new Date(curYear, curMonth - 1, 15)), notes: '' }
    ];

    // Recurring income sources
    state.incomeSources = [
        {
            id: 'src-salary', name: 'Monthly Salary', categoryId: 'cat-salary',
            amount: 850000, cadence: 'monthly',
            startDate: ymd(new Date(curYear, curMonth - 2, 1)),
            endDate: null, lastLoggedDate: getDateOffset(1), active: true,
            accountId: 'acc-bank', notes: 'Principal job'
        },
        {
            id: 'src-nysc', name: 'NYSC Allowance', categoryId: 'cat-allowance',
            amount: 33000, cadence: 'monthly',
            startDate: ymd(new Date(curYear, curMonth, 1)),
            endDate: ymd(new Date(curYear + 1, curMonth, 0)),
            lastLoggedDate: null, active: true, accountId: 'acc-cash', notes: 'Service year stipend'
        }
    ];

    // One-tap transaction templates
    state.quickAdds = [
        { id: 'qa-transport', label: 'Transport', type: 'expense', categoryId: 'cat-transport', amount: 1500, icon: 'fa-solid fa-bus' },
        { id: 'qa-data', label: 'Airtime / Data', type: 'expense', categoryId: 'cat-utilities', amount: 2000, icon: 'fa-solid fa-wifi' },
        { id: 'qa-lunch', label: 'Lunch', type: 'expense', categoryId: 'cat-food', amount: 2500, icon: 'fa-solid fa-bowl-food' }
    ];

    // Debts
    state.debts = [
        {
            id: 'debt-friend', name: 'Loan from a friend', counterparty: 'Chidi', kind: 'iOwe',
            originalAmount: 60000, createdDate: ymd(new Date(curYear, curMonth - 1, 2)),
            dueDate: ymd(new Date(curYear, curMonth + 1, 15)), notes: 'Emergency car repair',
            status: 'active',
            payments: [
                { id: 'pmt-1', amount: 20000, date: getDateOffset(9), note: 'First instalment', txId: null }
            ]
        },
        {
            id: 'debt-lent', name: 'Money lent out', counterparty: 'Emeka', kind: 'owedToMe',
            originalAmount: 25000, createdDate: getDateOffset(20),
            dueDate: getDateOffset(2), notes: 'Lent for transport', status: 'active',
            payments: [
                { id: 'pmt-l1', amount: 10000, date: getDateOffset(6), note: 'Part payment', txId: null }
            ]
        }
    ];

    // Savings goals / sinking funds
    state.goals = [
        {
            id: 'goal-aws', name: 'AWS Certification', targetAmount: 150000, savedAmount: 55000,
            targetDate: ymd(new Date(curYear, curMonth + 4, 1)),
            icon: 'fa-solid fa-graduation-cap', color: '#0ea5e9', status: 'active',
            contributions: [
                { id: 'gc-1', amount: 30000, date: ymd(new Date(curYear, curMonth - 1, 3)), note: 'Kickoff', txId: null },
                { id: 'gc-2', amount: 25000, date: getDateOffset(5), note: '', txId: null }
            ]
        },
        {
            id: 'goal-emergency', name: 'Emergency Fund', targetAmount: 500000, savedAmount: 120000,
            targetDate: null, icon: 'fa-solid fa-shield-halved', color: '#10b981', status: 'active',
            contributions: [
                { id: 'gc-3', amount: 120000, date: ymd(new Date(curYear, curMonth - 2, 15)), note: 'Rollover', txId: null }
            ]
        }
    ];

    // Investment portfolio
    state.investments = {
        holdings: [
            { id: 'hold-mtn', name: 'MTN Nigeria', ticker: 'MTNN', currency: 'NGN', account: 'NGX / Bamboo',
              units: 200, avgCost: 190, currentPrice: 235, notes: '' },
            { id: 'hold-voo', name: 'Vanguard S&P 500 ETF', ticker: 'VOO', currency: 'USD', account: 'Trove',
              units: 3, avgCost: 480, currentPrice: 520, notes: 'Long-term hold' }
        ],
        activity: [
            { id: 'ia-1', holdingId: 'hold-mtn', type: 'buy', units: 200, pricePerUnit: 190, amount: 38000, fee: 0, date: ymd(new Date(curYear, curMonth - 3, 8)), note: 'Initial position', txId: null, realizedPL: 0 },
            { id: 'ia-2', holdingId: 'hold-mtn', type: 'dividend', units: 0, pricePerUnit: 0, amount: 4200, fee: 0, date: getDateOffset(15), note: 'Interim dividend', txId: 'tx-s3', realizedPL: 0 },
            { id: 'ia-3', holdingId: 'hold-voo', type: 'buy', units: 3, pricePerUnit: 480, amount: 1440, fee: 0, date: ymd(new Date(curYear, curMonth - 2, 20)), note: '', txId: null, realizedPL: 0 }
        ]
    };

    state.settings.usdRate = 1600;

    // Cash accounts
    state.accounts = [
        { id: 'acc-bank', name: 'GTBank Current', type: 'bank', openingBalance: 250000, currency: 'NGN', notes: 'Main salary account', archived: false },
        { id: 'acc-cash', name: 'Cash / Wallet', type: 'cash', openingBalance: 15000, currency: 'NGN', notes: '', archived: false }
    ];
    state.settings.primaryAccountId = 'acc-bank';
    // Assign this month's sample transactions to the bank account.
    state.transactions.forEach(tx => {
        if (tx.id.startsWith('tx-s') || tx.id.startsWith('tx-e')) tx.accountId = 'acc-bank';
    });

    // Recurring expenses / bills
    state.recurringExpenses = [
        {
            id: 'rx-rent', name: 'Apartment Rent', categoryId: 'cat-housing', amount: 300000,
            cadence: 'monthly', startDate: ymd(new Date(curYear, curMonth - 2, 5)),
            endDate: null, lastLoggedDate: getDateOffset(5), active: true, accountId: 'acc-bank', notes: ''
        },
        {
            id: 'rx-dstv', name: 'DSTV Subscription', categoryId: 'cat-entertainment', amount: 24500,
            cadence: 'monthly', startDate: ymd(new Date(curYear, curMonth - 3, 6)),
            endDate: null, lastLoggedDate: ymd(new Date(curYear, curMonth - 1, 6)),
            active: true, accountId: 'acc-bank', notes: 'Premium package'
        }
    ];

    // One past monthly review
    state.reviews = [
        {
            id: 'rev-1', month: monthKey(new Date(curYear, curMonth - 1, 1)),
            note: 'Rent and food ate most of the budget. Cut back on eating out next month.',
            createdDate: ymd(new Date(curYear, curMonth, 3))
        }
    ];
}

// --- App Layout Navigation ---
// Includes both the desktop sidebar buttons (.nav-btn) and the mobile bottom
// nav bar (.mobile-nav-btn) so navigation works on every screen size.
const NAV_BUTTONS = document.querySelectorAll('.nav-btn, .mobile-nav-btn');
const VIEWS = document.querySelectorAll('.app-view');
const PAGE_TITLE = document.getElementById('page-title');

const TAB_TITLES = {
    dashboard: 'Home',
    transactions: 'Transactions',
    categories: 'Budgets & Categories',
    income: 'Income & Recurring',
    debts: 'Debts & Lending',
    held: "Money I'm Holding",
    goals: 'Goals',
    investments: 'Investments',
    networth: 'Net Worth',
    learn: 'Learn',
    more: 'More',
    settings: 'Data & Backup'
};

function switchToTab(targetTab) {
    if (!targetTab || !TAB_TITLES[targetTab]) return;

    NAV_BUTTONS.forEach(b => {
        b.classList.toggle('active', b.getAttribute('data-tab') === targetTab);
    });

    VIEWS.forEach(view => {
        view.classList.toggle('active', view.id === `view-${targetTab}`);
    });

    PAGE_TITLE.textContent = TAB_TITLES[targetTab];
    document.body.dataset.view = targetTab; // not data-tab: click handlers treat [data-tab] as a menu item

    // One primary action per screen: "Add Transaction" leads on the dashboard and the
    // transactions list; elsewhere the page's own "New …" button does, so it steps back.
    const addTxBtn = document.getElementById('open-add-transaction-modal');
    if (addTxBtn) {
        const leads = targetTab === 'dashboard' || targetTab === 'transactions';
        addTxBtn.classList.toggle('btn-primary', leads);
        addTxBtn.classList.toggle('btn-outline', !leads);
    }

    const monthFilter = document.getElementById('dashboard-month-filter-container');
    if (monthFilter) monthFilter.hidden = targetTab !== 'dashboard';

    if (targetTab === 'dashboard') {
        updateDashboard();
    } else if (targetTab === 'transactions') {
        renderTransactionsList();
        populateFilterCategories();
        renderQuickAddBar();
    } else if (targetTab === 'categories') {
        renderCategoriesManager();
        renderBudgetsManager();
        populateDropdowns();
        syncWantsCapInput();
    } else if (targetTab === 'income') {
        renderIncomeView();
    } else if (targetTab === 'debts') {
        renderDebtsView();
    } else if (targetTab === 'held') {
        renderHeldView();
    } else if (targetTab === 'goals') {
        renderGoalsView();
    } else if (targetTab === 'investments') {
        renderInvestmentsView();
    } else if (targetTab === 'networth') {
        renderNetWorthView();
    } else if (targetTab === 'learn') {
        renderLearnView();
    }

    if (typeof labelIconButtons === 'function') {
        labelIconButtons(document.getElementById(`view-${targetTab}`) || document);
    }
}

NAV_BUTTONS.forEach(btn => {
    btn.addEventListener('click', () => switchToTab(btn.getAttribute('data-tab')));
});

// Shortcut button redirects
document.getElementById('btn-view-all-transactions').addEventListener('click', () => {
    switchToTab('transactions');
});
document.getElementById('btn-quick-manage-budgets').addEventListener('click', () => {
    switchToTab('categories');
});

// Dashboard month filter
document.getElementById('dashboard-month-select').addEventListener('change', (e) => {
    activeDashboardMonth = e.target.value;
    updateDashboard();
});

// --- Date UI formatting ---
function updateDateDisplay() {
    const today = new Date();
    const options = { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' };
    document.getElementById('current-date-display').textContent = today.toLocaleDateString('en-US', options);
}

// Currency formatter for Nigerian Naira (₦)
const nairaFormatter = new Intl.NumberFormat('en-NG', {
    style: 'currency',
    currency: 'NGN',
    minimumFractionDigits: 2
});

function formatNaira(amount) {
    return nairaFormatter.format(amount);
}

const usdFormatter = new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 2
});

function formatMoney(amount, ccy) {
    return ccy === 'USD' ? usdFormatter.format(amount) : formatNaira(amount);
}

// --- Dashboard Month Filter ---
// 'YYYY-MM' string for the month shown on the dashboard, or null for the current month.
let activeDashboardMonth = null;

function getActiveMonth() {
    if (activeDashboardMonth) {
        const [year, month] = activeDashboardMonth.split('-').map(Number);
        return { year, month: month - 1 };
    }
    const now = new Date();
    return { year: now.getFullYear(), month: now.getMonth() };
}

function monthKey(date) {
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}

function populateMonthSelector() {
    const select = document.getElementById('dashboard-month-select');
    if (!select) return;

    const currentKey = monthKey(new Date());
    const keys = new Set([currentKey]);
    state.transactions.forEach(tx => {
        const d = new Date(tx.date);
        if (!isNaN(d)) keys.add(monthKey(d));
    });

    const sorted = [...keys].sort().reverse();
    const desired = activeDashboardMonth || currentKey;

    select.innerHTML = '';
    sorted.forEach(key => {
        const [year, month] = key.split('-').map(Number);
        const label = new Date(year, month - 1, 1).toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
        const opt = document.createElement('option');
        opt.value = key;
        opt.textContent = key === currentKey ? `${label} (Current)` : label;
        select.appendChild(opt);
    });

    activeDashboardMonth = sorted.includes(desired) ? desired : currentKey;
    select.value = activeDashboardMonth;
}

// --- Dynamic Visual Updates (Stats & Visualizations) ---
function updateDashboard() {
    populateMonthSelector();
    updateDashboardStats();
    renderRemindersBanner();
    renderTipBanner('dashboard-tip-banner');
    renderTodayStrip();
    renderComingUpWidget();
    renderQuickAddWidget();
    renderNeedsWantsWidget();
    renderDebtWidget();
    renderGoalsWidget();
    renderInvestmentsWidget();
    renderRecentTransactions();
    renderDashboardBudgets();
    renderCharts();
    if (typeof labelIconButtons === 'function') labelIconButtons(document.getElementById('view-dashboard'));
}

// Month income / expense totals for the active dashboard month.
function monthTotals() {
    const { year, month } = getActiveMonth();
    let income = 0, expense = 0;
    state.transactions.forEach(tx => {
        const d = new Date(tx.date);
        if (d.getFullYear() !== year || d.getMonth() !== month) return;
        if (tx.type === 'income') income += tx.amount;
        else expense += tx.amount;
    });
    return { income, expense };
}

function monthCategorySpend(catId, year, month) {
    return state.transactions
        .filter(tx => tx.type === 'expense' && tx.categoryId === catId)
        .filter(tx => {
            const d = new Date(tx.date);
            return d.getFullYear() === year && d.getMonth() === month;
        })
        .reduce((s, tx) => s + tx.amount, 0);
}

function updateDashboardStats() {
    const transactions = state.transactions;
    const { year: curYear, month: curMonth } = getActiveMonth();

    // Filter current month transactions
    const curMonthTx = transactions.filter(tx => {
        const d = new Date(tx.date);
        return d.getFullYear() === curYear && d.getMonth() === curMonth;
    });

    let totalIncome = 0;
    let totalExpense = 0;

    curMonthTx.forEach(tx => {
        if (tx.type === 'income') totalIncome += tx.amount;
        else totalExpense += tx.amount;
    });

    let savingsRate = 0;
    if (totalIncome > 0) {
        savingsRate = Math.round(((totalIncome - totalExpense) / totalIncome) * 100);
    }
    const visualSavingsRate = Math.max(0, savingsRate);

    // Card 1 is now the headline Net Worth (as of today, not tied to the month filter).
    const nw = netWorth();
    document.getElementById('stat-total-balance').textContent = formatNaira(nw);
    document.getElementById('stat-total-income').textContent = formatNaira(totalIncome);
    document.getElementById('stat-total-expenses').textContent = formatNaira(totalExpense);
    document.getElementById('stat-savings-rate').textContent = `${savingsRate}%`;

    // Savings bar width
    const savingsBar = document.getElementById('savings-progress-bar');
    savingsBar.style.width = `${Math.min(100, visualSavingsRate)}%`;

    // Net-worth trend vs the previous monthly snapshot.
    const balanceTrend = document.getElementById('balance-trend');
    const prev = previousNetWorthSnapshot();
    if (prev === null) {
        balanceTrend.className = "trend trend-neutral";
        balanceTrend.textContent = '';
    } else {
        const delta = nw - prev;
        if (delta > 0) {
            balanceTrend.className = "trend trend-up";
            balanceTrend.innerHTML = `<i class="fa-solid fa-arrow-trend-up"></i> +${formatNaira(delta)} this month`;
        } else if (delta < 0) {
            balanceTrend.className = "trend trend-down";
            balanceTrend.innerHTML = `<i class="fa-solid fa-arrow-trend-down"></i> ${formatNaira(delta)} this month`;
        } else {
            balanceTrend.className = "trend trend-neutral";
            balanceTrend.textContent = 'Flat this month';
        }
    }
}

function renderRecentTransactions() {
    const listContainer = document.getElementById('dashboard-recent-transactions');
    listContainer.innerHTML = '';

    const sorted = [...state.transactions].sort((a, b) => new Date(b.date) - new Date(a.date));
    const recent = sorted.slice(0, 5);

    if (recent.length === 0) {
        listContainer.innerHTML = `
            <div class="no-data-placeholder">
                <i class="fa-solid fa-receipt"></i>
                <p>No recent transactions. Add your first spending or income to get started!</p>
            </div>
        `;
        return;
    }

    recent.forEach(tx => {
        const cat = state.categories.find(c => c.id === tx.categoryId) || { name: 'Unknown', color: '#64748b', icon: 'fa-solid fa-circle-nodes' };
        const formattedDate = new Date(tx.date).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
        const isExpense = tx.type === 'expense';
        const sign = isExpense ? '-' : '+';
        const amtClass = isExpense ? 'text-danger' : 'text-success';

        const item = document.createElement('div');
        item.className = 'recent-item';
        item.innerHTML = `
            <div class="recent-item-left">
                <div class="recent-item-icon" style="background: ${cat.color}15; color: ${cat.color}">
                    <i class="${cat.icon}"></i>
                </div>
                <div class="recent-item-details">
                    <span class="recent-item-title">${escapeHtml(tx.title)}</span>
                    <span class="recent-item-date">${formattedDate} • ${escapeHtml(cat.name)}</span>
                </div>
            </div>
            <div class="recent-item-amount ${amtClass}">
                ${sign}${formatNaira(tx.amount)}
            </div>
        `;
        listContainer.appendChild(item);
    });
}

function renderDashboardBudgets() {
    const budgetContainer = document.getElementById('dashboard-budget-list');
    budgetContainer.innerHTML = '';

    const activeBudgets = Object.keys(state.budgets);

    if (activeBudgets.length === 0) {
        budgetContainer.innerHTML = `
            <div class="no-data-placeholder">
                <i class="fa-solid fa-bullseye"></i>
                <p>No budgets set. Go to Budgets to set monthly spending limits.</p>
            </div>
        `;
        return;
    }

    const { year: curYear, month: curMonth } = getActiveMonth();

    activeBudgets.forEach(catId => {
        const cat = state.categories.find(c => c.id === catId);
        if (!cat) return;

        const limit = state.budgets[catId];

        // Sum current month transactions under this category
        const spent = state.transactions
            .filter(tx => tx.categoryId === catId && tx.type === 'expense')
            .filter(tx => {
                const d = new Date(tx.date);
                return d.getFullYear() === curYear && d.getMonth() === curMonth;
            })
            .reduce((sum, tx) => sum + tx.amount, 0);

        const percentage = limit > 0 ? Math.round((spent / limit) * 100) : 0;
        let barClass = 'progress-safe';
        if (percentage >= 90) {
            barClass = 'progress-danger';
        } else if (percentage >= 65) {
            barClass = 'progress-warning';
        }

        const item = document.createElement('div');
        item.className = 'budget-limit-item';
        item.innerHTML = `
            <div class="budget-limit-info">
                <span class="budget-limit-name">
                    <span class="category-dot" style="background-color: ${cat.color}"></span>
                    ${escapeHtml(cat.name)}
                </span>
                <span class="budget-limit-values">
                    <strong>${formatNaira(spent)}</strong> / ${formatNaira(limit)} (${percentage}%)
                </span>
            </div>
            <div class="budget-progress-track">
                <div class="budget-progress-bar ${barClass}" style="width: ${Math.min(100, percentage)}%"></div>
            </div>
        `;
        budgetContainer.appendChild(item);
    });
}

// --- Chart Rendering System ---
function renderCharts() {
    const transactions = state.transactions;
    const { year: curYear, month: curMonth } = getActiveMonth();
    const ct = chartTheme();

    // 1. Donut Chart Data: Category Breakdown (Expenses Only, Current Month)
    const curMonthExpenses = transactions.filter(tx => {
        const d = new Date(tx.date);
        return tx.type === 'expense' && d.getFullYear() === curYear && d.getMonth() === curMonth;
    });

    const categorySums = {};
    curMonthExpenses.forEach(tx => {
        categorySums[tx.categoryId] = (categorySums[tx.categoryId] || 0) + tx.amount;
    });

    const donutDataLabels = [];
    const donutDataValues = [];
    const donutColors = [];

    Object.keys(categorySums).forEach(catId => {
        const cat = state.categories.find(c => c.id === catId) || { name: 'Unknown', color: '#64748b' };
        donutDataLabels.push(cat.name);
        donutDataValues.push(categorySums[catId]);
        donutColors.push(cat.color);
    });

    const donutOverlay = document.getElementById('category-donut-no-data');
    if (donutDataValues.length === 0) {
        donutOverlay.classList.remove('hidden');
    } else {
        donutOverlay.classList.add('hidden');
    }

    if (categoryChartInstance) {
        categoryChartInstance.destroy();
    }

    if (donutDataValues.length > 0) {
        const donutTotal = donutDataValues.reduce((s, v) => s + v, 0);
        const donutCtx = document.getElementById('categoryDonutChart').getContext('2d');
        categoryChartInstance = new Chart(donutCtx, {
            type: 'doughnut',
            data: {
                labels: donutDataLabels,
                datasets: [{
                    data: donutDataValues,
                    backgroundColor: donutColors,
                    borderColor: ct.surface,
                    borderWidth: 2,
                    hoverOffset: 6
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                plugins: {
                    legend: {
                        position: 'bottom',
                        align: 'start',
                        labels: {
                            color: ct.strong,
                            font: { family: 'Source Sans 3', size: 12 },
                            usePointStyle: true,
                            boxWidth: 8,
                            padding: 8,
                            // Put the amount + share in the legend text so the chart
                            // never relies on colour alone to convey the data.
                            generateLabels: function(chart) {
                                return chart.data.labels.map((label, i) => {
                                    const v = chart.data.datasets[0].data[i];
                                    const pct = donutTotal ? Math.round(v / donutTotal * 100) : 0;
                                    return {
                                        text: `${label} — ${formatNaira(v)} (${pct}%)`,
                                        fillStyle: chart.data.datasets[0].backgroundColor[i],
                                        strokeStyle: chart.data.datasets[0].backgroundColor[i],
                                        pointStyle: 'circle',
                                        index: i
                                    };
                                });
                            }
                        }
                    },
                    tooltip: {
                        callbacks: {
                            label: function(context) {
                                const pct = donutTotal ? Math.round(context.raw / donutTotal * 100) : 0;
                                return `${context.label || ''}: ${formatNaira(context.raw)} (${pct}%)`;
                            }
                        }
                    }
                },
                cutout: '72%'
            }
        });
        const donutCanvas = document.getElementById('categoryDonutChart');
        donutCanvas.setAttribute('role', 'img');
        donutCanvas.setAttribute('aria-label',
            'Expenses by category: ' + donutDataLabels.map((l, i) => `${l} ${formatNaira(donutDataValues[i])}`).join(', '));
    }

    // 2. Bar Chart: Last 6 Months (Income vs Expense Comparison)
    const monthlySummary = {};
    
    for (let i = 5; i >= 0; i--) {
        const d = new Date(curYear, curMonth - i, 1);
        const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
        const labelName = d.toLocaleDateString('en-US', { month: 'short', year: '2-digit' });
        monthlySummary[key] = { label: labelName, income: 0, expense: 0 };
    }

    transactions.forEach(tx => {
        const txDate = new Date(tx.date);
        const key = `${txDate.getFullYear()}-${String(txDate.getMonth() + 1).padStart(2, '0')}`;
        
        if (monthlySummary[key]) {
            if (tx.type === 'income') monthlySummary[key].income += tx.amount;
            else monthlySummary[key].expense += tx.amount;
        }
    });

    const barLabels = [];
    const barIncome = [];
    const barExpense = [];

    Object.keys(monthlySummary).forEach(key => {
        barLabels.push(monthlySummary[key].label);
        barIncome.push(monthlySummary[key].income);
        barExpense.push(monthlySummary[key].expense);
    });

    const trendOverlay = document.getElementById('monthly-trend-no-data');
    const hasData = barIncome.some(v => v > 0) || barExpense.some(v => v > 0);
    if (!hasData) {
        trendOverlay.classList.remove('hidden');
    } else {
        trendOverlay.classList.add('hidden');
    }

    if (trendChartInstance) {
        trendChartInstance.destroy();
    }

    if (hasData) {
        const trendCtx = document.getElementById('monthlyTrendChart').getContext('2d');

        const tint = (hex) => {
            const n = hex.replace('#', '');
            const r = parseInt(n.slice(0, 2), 16), g = parseInt(n.slice(2, 4), 16), b = parseInt(n.slice(4, 6), 16);
            return `rgba(${r}, ${g}, ${b}, 0.55)`;
        };
        const greenFill = tint(ct.success);
        const redFill = tint(ct.danger);

        const totalIn = barIncome.reduce((s, v) => s + v, 0);
        const totalOut = barExpense.reduce((s, v) => s + v, 0);

        trendChartInstance = new Chart(trendCtx, {
            type: 'bar',
            data: {
                labels: barLabels,
                datasets: [
                    {
                        label: `Income  ${formatNaira(totalIn)}`,
                        data: barIncome,
                        backgroundColor: greenFill,
                        borderColor: ct.success,
                        borderWidth: 1,
                        borderRadius: 6,
                        maxBarThickness: 24
                    },
                    {
                        label: `Expenses  ${formatNaira(totalOut)}`,
                        data: barExpense,
                        backgroundColor: redFill,
                        borderColor: ct.danger,
                        borderWidth: 1,
                        borderRadius: 6,
                        maxBarThickness: 24
                    }
                ]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                scales: {
                    x: {
                        grid: { display: false },
                        ticks: { color: ct.text, font: { family: 'Source Sans 3', size: 11 } }
                    },
                    y: {
                        grid: { color: ct.grid },
                        ticks: {
                            color: ct.text,
                            font: { family: 'Source Sans 3', size: 11 },
                            callback: (v) => '₦' + (v >= 1000 ? Math.round(v / 1000) + 'k' : v)
                        }
                    }
                },
                plugins: {
                    legend: {
                        position: 'top',
                        labels: {
                            color: ct.strong,
                            font: { family: 'Source Sans 3', size: 12 },
                            usePointStyle: true,
                            padding: 14
                        }
                    },
                    tooltip: {
                        callbacks: {
                            label: (c) => `${c.dataset.label.split('  ')[0]}: ${formatNaira(c.raw)}`
                        }
                    }
                }
            }
        });
        const trendCanvas = document.getElementById('monthlyTrendChart');
        trendCanvas.setAttribute('role', 'img');
        trendCanvas.setAttribute('aria-label',
            'Income vs expenses over ' + barLabels.length + ' months. ' +
            barLabels.map((l, i) => `${l}: income ${formatNaira(barIncome[i])}, expenses ${formatNaira(barExpense[i])}`).join('. '));
    }
}

// --- Transactions list: one compact, month-grouped list on every screen size ---
let txTypeFilter = 'all';

function txDayLabel(dateStr) {
    const d = new Date(dateStr + 'T00:00:00');
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const days = Math.round((today - d) / 86400000);
    if (days === 0) return 'Today';
    if (days === 1) return 'Yesterday';
    const opts = { weekday: 'short', month: 'short', day: 'numeric' };
    if (d.getFullYear() !== today.getFullYear()) opts.year = 'numeric';
    return d.toLocaleDateString('en-US', opts);
}

function txRowHtml(tx) {
    const cat = state.categories.find(c => c.id === tx.categoryId) || { name: 'Uncategorised', color: '#B08968', icon: 'fa-solid fa-circle-nodes' };
    const isIncome = tx.type === 'income';
    const acc = tx.accountId ? accountById(tx.accountId) : null;
    const meta = [txDayLabel(tx.date), acc ? acc.name : ''].filter(Boolean).map(escapeHtml).join(' · ');
    const want = !isIncome && cat.priority === 'want' ? '<span class="tx-want">Want</span>' : '';
    const sign = isIncome ? '+' : '−';
    return `
        <button type="button" class="tx-row" data-tx-id="${escapeHtml(tx.id)}"
            aria-label="${escapeHtml(tx.title)}, ${isIncome ? 'money in' : 'money out'} ${formatNaira(tx.amount)}, ${escapeHtml(txDayLabel(tx.date))}. Edit">
            <span class="tx-icon" style="--cat:${cat.color}"><i class="${cat.icon}" aria-hidden="true"></i></span>
            <span class="tx-main">
                <span class="tx-title">${escapeHtml(tx.title)}</span>
                <span class="tx-meta">${meta}</span>
            </span>
            <span class="tx-end">
                <span class="tx-amount ${isIncome ? 'tx-in' : 'tx-out'}">${sign}${formatNaira(tx.amount)}</span>
                <span class="tx-cat">${want}${escapeHtml(cat.name)}</span>
            </span>
        </button>`;
}

function txGroupHtml(label, txs) {
    const totalIn = txs.filter(t => t.type === 'income').reduce((s, t) => s + t.amount, 0);
    const totalOut = txs.filter(t => t.type === 'expense').reduce((s, t) => s + t.amount, 0);
    return `
        <section class="glass-card tx-group">
            <header class="tx-group-head">
                <h2>${escapeHtml(label)}</h2>
                <p class="tx-group-totals">
                    <span>In <strong class="tx-in">${formatNaira(totalIn)}</strong></span>
                    <span>Out <strong>${formatNaira(totalOut)}</strong></span>
                </p>
            </header>
            <div class="tx-rows">${txs.map(txRowHtml).join('')}</div>
        </section>`;
}

function renderTransactionsList() {
    const list = document.getElementById('transactions-list');
    const emptyState = document.getElementById('empty-transactions-state');

    const searchValue = document.getElementById('tx-search').value.trim().toLowerCase();
    const catValue = document.getElementById('filter-category').value;
    const sortValue = document.getElementById('filter-sort').value;
    const priorityValue = document.getElementById('filter-priority').value;

    const filtered = state.transactions.filter(tx => {
        const cat = state.categories.find(c => c.id === tx.categoryId) || { name: '' };
        const matchSearch = !searchValue ||
                            tx.title.toLowerCase().includes(searchValue) ||
                            cat.name.toLowerCase().includes(searchValue) ||
                            (tx.notes && tx.notes.toLowerCase().includes(searchValue));
        const matchType = txTypeFilter === 'all' || tx.type === txTypeFilter;
        const matchCat = catValue === 'all' || tx.categoryId === catValue;
        const matchPriority = priorityValue === 'all' ||
                              (tx.type === 'expense' && cat.priority === priorityValue);
        return matchSearch && matchType && matchCat && matchPriority;
    });

    filtered.sort((a, b) => {
        if (sortValue === 'date-asc') return a.date.localeCompare(b.date);
        if (sortValue === 'amount-desc') return b.amount - a.amount;
        if (sortValue === 'amount-asc') return a.amount - b.amount;
        return b.date.localeCompare(a.date);
    });

    // Date order: one card per month with its own In / Out totals. Amount order: one card.
    let html = '';
    if (filtered.length && sortValue.startsWith('date')) {
        const groups = new Map();
        filtered.forEach(tx => {
            const key = tx.date.slice(0, 7);
            if (!groups.has(key)) groups.set(key, []);
            groups.get(key).push(tx);
        });
        groups.forEach((txs, key) => {
            const [y, m] = key.split('-').map(Number);
            html += txGroupHtml(new Date(y, m - 1, 1).toLocaleDateString('en-US', { month: 'long', year: 'numeric' }), txs);
        });
    } else if (filtered.length) {
        html = txGroupHtml(sortValue === 'amount-desc' ? 'Largest first' : 'Smallest first', filtered);
    }
    list.innerHTML = html;
    emptyState.classList.toggle('hidden', filtered.length > 0);

    // A dot on the filter button when a hidden filter is narrowing the list.
    const narrowed = catValue !== 'all' || priorityValue !== 'all' || sortValue !== 'date-desc';
    document.getElementById('tx-filter-dot').hidden = !narrowed;
}

document.getElementById('transactions-list').addEventListener('click', (e) => {
    const row = e.target.closest('.tx-row');
    if (row) editTransaction(row.dataset.txId);
});

document.querySelectorAll('[data-type-filter]').forEach(chip => {
    chip.addEventListener('click', () => {
        txTypeFilter = chip.dataset.typeFilter;
        document.querySelectorAll('[data-type-filter]').forEach(c =>
            c.setAttribute('aria-pressed', String(c === chip)));
        renderTransactionsList();
    });
});

document.getElementById('tx-filter-toggle').addEventListener('click', (e) => {
    const panel = document.getElementById('tx-more-filters');
    panel.hidden = !panel.hidden;
    e.currentTarget.setAttribute('aria-expanded', String(!panel.hidden));
});

function populateFilterCategories() {
    const filterCatSelect = document.getElementById('filter-category');
    const prevVal = filterCatSelect.value;
    filterCatSelect.innerHTML = '<option value="all">All categories</option>';
    
    state.categories.forEach(cat => {
        const opt = document.createElement('option');
        opt.value = cat.id;
        opt.textContent = cat.name;
        filterCatSelect.appendChild(opt);
    });

    if (Array.from(filterCatSelect.options).some(o => o.value === prevVal)) {
        filterCatSelect.value = prevVal;
    }
}

document.getElementById('btn-clear-filters').addEventListener('click', () => {
    document.getElementById('tx-search').value = '';
    txTypeFilter = 'all';
    document.querySelectorAll('[data-type-filter]').forEach(c =>
        c.setAttribute('aria-pressed', String(c.dataset.typeFilter === 'all')));
    document.getElementById('filter-category').value = 'all';
    document.getElementById('filter-sort').value = 'date-desc';
    document.getElementById('filter-priority').value = 'all';
    renderTransactionsList();
});

document.getElementById('tx-search').addEventListener('input', renderTransactionsList);
document.getElementById('filter-category').addEventListener('change', renderTransactionsList);
document.getElementById('filter-sort').addEventListener('change', renderTransactionsList);
document.getElementById('filter-priority').addEventListener('change', renderTransactionsList);

window.editTransaction = function(id) {
    const tx = state.transactions.find(t => t.id === id);
    if (tx) openTxModal(tx);
};

window.deleteTransaction = async function(id) {
    if (!await confirmDialog({ message: "Are you sure you want to delete this transaction?" })) return false;
    state.transactions = state.transactions.filter(t => t.id !== id);
    saveData();
    renderTransactionsList();
    updateDashboard();
    showToast("Transaction deleted successfully", "success");
    return true;
};

// --- Budgets & Categories page: one compact list, budgets shown on each row ---
let selectedCategoryTab = 'expense';

document.querySelectorAll('[data-cat-type]').forEach(btn => {
    btn.addEventListener('click', () => {
        selectedCategoryTab = btn.getAttribute('data-cat-type');
        document.querySelectorAll('[data-cat-type]').forEach(b =>
            b.setAttribute('aria-pressed', String(b === btn)));
        renderCategoriesManager();
    });
});

function thisMonth() {
    const now = new Date();
    return { year: now.getFullYear(), month: now.getMonth() };
}

function budgetTone(spent, limit) {
    const pct = limit > 0 ? (spent / limit) * 100 : 0;
    if (pct > 100) return 'over';
    if (pct >= 80) return 'close';
    return 'ok';
}

function monthIncomeFor(catId, year, month) {
    return state.transactions
        .filter(tx => tx.type === 'income' && tx.categoryId === catId)
        .filter(tx => { const d = new Date(tx.date); return d.getFullYear() === year && d.getMonth() === month; })
        .reduce((s, tx) => s + tx.amount, 0);
}

function renderCategoriesManager() {
    const list = document.getElementById('categories-list');
    if (!list) return;
    const { year, month } = thisMonth();
    const isExpense = selectedCategoryTab === 'expense';

    const rows = state.categories
        .filter(c => c.type === selectedCategoryTab)
        .map(cat => {
            const limit = isExpense ? (state.budgets[cat.id] || 0) : 0;
            const amount = isExpense ? monthCategorySpend(cat.id, year, month) : monthIncomeFor(cat.id, year, month);
            return { cat, limit, amount, pct: limit ? amount / limit : -1 };
        })
        // What needs attention first: the fullest budgets, then unbudgeted by size.
        .sort((a, b) => (b.pct - a.pct) || (b.amount - a.amount) || a.cat.name.localeCompare(b.cat.name));

    if (rows.length === 0) {
        list.innerHTML = `<p class="cat-empty">No ${isExpense ? 'spending' : 'income'} categories yet.</p>`;
        return;
    }

    list.innerHTML = rows.map(({ cat, limit, amount }) => {
        const tag = isExpense
            ? `<span class="cat-tag cat-tag-${cat.priority === 'want' ? 'want' : 'need'}">${cat.priority === 'want' ? 'Want' : 'Need'}</span>`
            : '';
        let end;
        let bar = '';
        if (limit) {
            const tone = budgetTone(amount, limit);
            const left = limit - amount;
            end = `<span class="cat-amount cat-${tone}">${formatNaira(amount)}</span>
                   <span class="cat-sub${left < 0 ? ' cat-over' : ''}">${left >= 0 ? `of ${formatNaira(limit)}` : `${formatNaira(-left)} over`}</span>`;
            bar = `<span class="cat-bar" aria-hidden="true"><span class="cat-bar-fill cat-${tone}" style="width:${Math.min(100, Math.round((amount / limit) * 100))}%"></span></span>`;
        } else {
            end = `<span class="cat-amount">${formatNaira(amount)}</span>
                   <span class="cat-sub">${isExpense ? 'No budget' : 'this month'}</span>`;
        }
        const budgetLine = limit ? ` of ${formatNaira(limit)}` : '';
        return `
            <button type="button" class="cat-row" data-cat-id="${escapeHtml(cat.id)}"
                aria-label="${escapeHtml(cat.name)}: ${formatNaira(amount)}${budgetLine} this month. Edit">
                <span class="tx-icon" style="--cat:${cat.color}"><i class="${cat.icon}" aria-hidden="true"></i></span>
                <span class="cat-main">
                    <span class="cat-name-line"><span class="cat-name">${escapeHtml(cat.name)}</span>${tag}</span>
                    ${categoryExamples(cat) ? `<span class="cat-examples">${escapeHtml(categoryExamples(cat))}</span>` : ''}
                    ${bar}
                </span>
                <span class="cat-end">${end}</span>
            </button>`;
    }).join('');
}

document.getElementById('categories-list').addEventListener('click', (e) => {
    const row = e.target.closest('.cat-row');
    if (row) openCatModal(state.categories.find(c => c.id === row.dataset.catId));
});

// The card at the top: this month's spending against the budgets, and the Wants cap.
function renderBudgetsManager() {
    const box = document.getElementById('budget-overview');
    if (!box) return;
    const { year, month } = thisMonth();
    const monthName = new Date(year, month, 1).toLocaleDateString('en-US', { month: 'long' });

    const budgeted = Object.keys(state.budgets).filter(id => state.categories.some(c => c.id === id));
    const totalLimit = budgeted.reduce((s, id) => s + state.budgets[id], 0);
    const spentInBudgets = budgeted.reduce((s, id) => s + monthCategorySpend(id, year, month), 0);
    const over = budgeted.filter(id => monthCategorySpend(id, year, month) > state.budgets[id]).length;

    const wantIds = state.categories.filter(c => c.type === 'expense' && c.priority === 'want').map(c => c.id);
    const wantSpent = wantIds.reduce((s, id) => s + monthCategorySpend(id, year, month), 0);
    const cap = state.settings.wantsMonthlyCap;

    let main;
    if (totalLimit > 0) {
        const tone = budgetTone(spentInBudgets, totalLimit);
        const left = totalLimit - spentInBudgets;
        main = `
            <p class="budget-overview-label">${monthName} budgets</p>
            <p class="budget-overview-value">${formatNaira(Math.abs(left))} <span>${left >= 0 ? 'left' : 'over'}</span></p>
            <div class="cat-bar cat-bar-lg"><span class="cat-bar-fill cat-${tone}" style="width:${Math.min(100, Math.round((spentInBudgets / totalLimit) * 100))}%"></span></div>
            <p class="budget-overview-sub">${formatNaira(spentInBudgets)} spent of ${formatNaira(totalLimit)} across ${budgeted.length} ${budgeted.length === 1 ? 'budget' : 'budgets'}${over ? ` · <strong class="cat-over">${over} over</strong>` : ''}</p>`;
    } else {
        main = `
            <p class="budget-overview-label">${monthName} budgets</p>
            <p class="budget-overview-sub">No budgets yet. Tap a spending category below to give it a monthly limit.</p>`;
    }

    const capText = cap
        ? `${formatNaira(wantSpent)} of ${formatNaira(cap)}`
        : 'No cap set';
    const capTone = cap ? budgetTone(wantSpent, cap) : '';
    box.innerHTML = `
        ${main}
        <div class="budget-overview-wants">
            <span>Wants cap</span>
            <span class="${cap ? `cat-${capTone}` : 'cat-sub'}">${capText}</span>
            <button type="button" class="btn-text" id="btn-edit-wants-cap">${cap ? 'Edit' : 'Set'}</button>
        </div>`;
    document.getElementById('btn-edit-wants-cap').addEventListener('click', () => {
        syncWantsCapInput();
        document.getElementById('wants-cap-modal').classList.add('active');
    });
}

window.deleteCategory = async function(id) {
    const inUse = state.transactions.some(t => t.categoryId === id);

    if (inUse) {
        showToast("This category is linked to existing transactions. Delete or re-categorize those first.", "danger");
        return false;
    }

    if (!await confirmDialog({ message: "Are you sure you want to delete this category?" })) return false;

    if (state.budgets[id]) {
        delete state.budgets[id];
    }

    state.categories = state.categories.filter(c => c.id !== id);
    saveData();
    renderCategoriesManager();
    renderBudgetsManager();
    populateDropdowns();
    updateDashboard();
    showToast("Category removed successfully", "success");
    return true;
};

function populateDropdowns() {
    const txSelect = document.getElementById('tx-category');
    const prevTxVal = txSelect.value;
    txSelect.innerHTML = '';

    state.categories.forEach(cat => {
        const opt = document.createElement('option');
        opt.value = cat.id;
        opt.textContent = cat.name;
        txSelect.appendChild(opt);
    });

    if (Array.from(txSelect.options).some(o => o.value === prevTxVal)) txSelect.value = prevTxVal;
}

function toggleTxModalCategories() {
    const checkedType = document.querySelector('input[name="tx-type"]:checked').value;
    const txSelect = document.getElementById('tx-category');
    txSelect.innerHTML = '';

    state.categories
        .filter(c => c.type === checkedType)
        .forEach(cat => {
            const opt = document.createElement('option');
            opt.value = cat.id;
            opt.textContent = cat.name;
            txSelect.appendChild(opt);
        });
}

document.querySelectorAll('input[name="tx-type"]').forEach(input => {
    input.addEventListener('change', () => { toggleTxModalCategories(); suggestTxCategory(); updateTxCategoryHint(); });
});

// While adding a transaction, the category follows the title (until the user
// picks one), and a line under it says what the chosen category covers.
let txCategoryTouched = false;
let txCategorySuggested = false;

function updateTxCategoryHint() {
    const hint = document.getElementById('tx-category-hint');
    const cat = state.categories.find(c => c.id === document.getElementById('tx-category').value);
    const examples = categoryExamples(cat);
    hint.hidden = !examples || Boolean(txOwnerPerson());
    hint.innerHTML = examples
        ? `${txCategorySuggested ? '<strong>Suggested from the title.</strong> ' : ''}${escapeHtml(cat.name)} covers: ${escapeHtml(examples)}`
        : '';
}

function suggestTxCategory() {
    if (editingTxId || txCategoryTouched) return;
    const type = document.querySelector('input[name="tx-type"]:checked').value;
    const cat = suggestCategory(document.getElementById('tx-title').value, type);
    if (cat) document.getElementById('tx-category').value = cat.id;
    txCategorySuggested = Boolean(cat);
}

document.getElementById('tx-title').addEventListener('input', () => { suggestTxCategory(); updateTxCategoryHint(); });
document.getElementById('tx-category').addEventListener('change', () => {
    txCategoryTouched = true;
    txCategorySuggested = false;
    updateTxCategoryHint();
});

// --- Transaction Actions: Create Modal & Form Handling ---
const txModal = document.getElementById('transaction-modal');
const openTxModalBtn = document.getElementById('open-add-transaction-modal');
const closeTxModalBtn = document.getElementById('btn-close-tx-modal');
const cancelTxModalBtn = document.getElementById('btn-cancel-tx');

// Id of the transaction currently being edited, or null when adding a new one.
let editingTxId = null;

// "Whose money?" appears once someone is on the Money I'm holding page. Picking a
// person saves the entry to their money instead of your income or spending.
function txOwnerPerson() {
    const group = document.getElementById('tx-owner-group');
    return group.hidden ? null : heldPersonById(document.getElementById('tx-owner').value);
}

function syncTxOwner() {
    const person = txOwnerPerson();
    document.getElementById('tx-category-group').hidden = Boolean(person);
    const hint = document.getElementById('tx-owner-hint');
    hint.hidden = !person;
    hint.textContent = person ? `This goes to ${person.name}'s money. It won't count as your income or spending.` : '';
    updateTxCategoryHint();
}

function fillTxOwner(tx) {
    // An entry tied to a debt, goal or investment is always yours.
    const linked = Boolean(tx) && [...state.debts.flatMap(d => d.payments), ...state.goals.flatMap(g => g.contributions),
        ...state.investments.activity].some(x => x.txId === tx.id);
    document.getElementById('tx-owner-group').hidden = state.held.length === 0 || linked;
    document.getElementById('tx-owner').innerHTML = '<option value="">Mine</option>' +
        state.held.map(p => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.name)}</option>`).join('');
    syncTxOwner();
}

document.getElementById('tx-owner').addEventListener('change', syncTxOwner);

function openTxModal(tx = null) {
    editingTxId = tx ? tx.id : null;
    document.getElementById('modal-transaction-title').textContent = tx ? 'Edit Transaction' : 'Add Transaction';

    if (tx) {
        document.querySelector(`input[name="tx-type"][value="${tx.type}"]`).checked = true;
        toggleTxModalCategories();
        document.getElementById('tx-date').value = tx.date;
        document.getElementById('tx-title').value = tx.title;
        document.getElementById('tx-amount').value = tx.amount;
        document.getElementById('tx-category').value = tx.categoryId;
        document.getElementById('tx-notes').value = tx.notes || '';
        fillAccountSelect(document.getElementById('tx-account'), tx.accountId || '');
    } else {
        document.getElementById('type-expense').checked = true;
        toggleTxModalCategories();
        document.getElementById('tx-date').value = new Date().toISOString().split('T')[0];
        document.getElementById('tx-title').value = '';
        document.getElementById('tx-amount').value = '';
        document.getElementById('tx-notes').value = '';
        fillAccountSelect(document.getElementById('tx-account'));
    }

    txCategoryTouched = false;
    txCategorySuggested = false;
    fillTxOwner(tx);

    // Editing is where a transaction is deleted (tap a row in the list to edit it).
    document.getElementById('btn-delete-tx').hidden = !tx;
    syncAccountFieldVisibility();
    txModal.classList.add('active');
}

document.getElementById('btn-delete-tx').addEventListener('click', async () => {
    const id = editingTxId;
    if (id && await deleteTransaction(id)) closeTxModal();
});

function closeTxModal() {
    txModal.classList.remove('active');
    editingTxId = null;
}

openTxModalBtn.addEventListener('click', () => openTxModal());
closeTxModalBtn.addEventListener('click', closeTxModal);
cancelTxModalBtn.addEventListener('click', closeTxModal);
document.getElementById('mobile-add-tx-btn').addEventListener('click', () => openTxModal());

document.getElementById('transaction-form').addEventListener('submit', (e) => {
    e.preventDefault();

    const type = document.querySelector('input[name="tx-type"]:checked').value;
    const date = document.getElementById('tx-date').value;
    const title = document.getElementById('tx-title').value.trim();
    const amount = parseFloat(document.getElementById('tx-amount').value);
    const categoryId = document.getElementById('tx-category').value;
    const notes = document.getElementById('tx-notes').value.trim();
    const accountId = document.getElementById('tx-account').value || null;

    if (!title || isNaN(amount) || amount <= 0 || !categoryId || !date) {
        showToast("Please fill in all required fields accurately", "danger");
        return;
    }

    const wasEditing = Boolean(editingTxId);

    const owner = txOwnerPerson();
    if (owner) {
        if (editingTxId) state.transactions = state.transactions.filter(t => t.id !== editingTxId);
        else touchStreak();
        owner.entries.push({
            id: makeId('he'), kind: type === 'income' ? 'in' : 'out', amount: heldRound(amount), date,
            note: notes ? `${title} — ${notes}` : title, accountId, preCounted: false
        });
        closeTxModal();
        refreshAfterHeldChange();
        showToast(`${owner.name}: ${heldBalanceText(heldBalance(owner))}`, 'success');
        return;
    }

    if (editingTxId) {
        const existing = state.transactions.find(t => t.id === editingTxId);
        if (existing) {
            Object.assign(existing, { title, type, amount, categoryId, date, notes, accountId });
        }
    } else {
        const txId = 'tx-' + Date.now() + Math.random().toString(36).slice(2, 6);
        state.transactions.push({ id: txId, title, type, amount, categoryId, date, notes, accountId });
        touchStreak();
    }

    saveData();
    closeTxModal();
    updateDashboard();
    if (document.getElementById('view-transactions').classList.contains('active')) {
        renderTransactionsList();
    }
    showToast(wasEditing ? "Transaction updated successfully" : "Transaction saved successfully", "success");
});

// --- Category Actions: Create Modal & Form Handling ---
const catModal = document.getElementById('category-modal');
const openCatModalBtn = document.getElementById('btn-create-category');
const closeCatModalBtn = document.getElementById('btn-close-cat-modal');
const cancelCatModalBtn = document.getElementById('btn-cancel-cat');
const catColorInput = document.getElementById('cat-color');
initColorPicker('cat-color');
initColorPicker('goal-color');
catColorInput.addEventListener('input', () => tintIconPicker('cat-icon', catColorInput.value));
document.getElementById('goal-color').addEventListener('input', (e) => tintIconPicker('goal-icon', e.target.value));

// Id of the category being edited, or null when creating one.
let editingCatId = null;

function syncCatModalFields() {
    const type = document.querySelector('input[name="cat-type"]:checked').value;
    document.getElementById('cat-priority-group').hidden = type !== 'expense';
    document.getElementById('cat-limit-group').hidden = type !== 'expense';
}
document.querySelectorAll('input[name="cat-type"]').forEach(r => r.addEventListener('change', syncCatModalFields));

function openCatModal(cat = null) {
    editingCatId = cat ? cat.id : null;
    const type = cat ? cat.type : selectedCategoryTab;
    document.getElementById('cat-modal-title').textContent = cat ? 'Edit category' : 'New category';
    document.getElementById('btn-save-cat').textContent = cat ? 'Save category' : 'Create category';
    document.getElementById(`cat-type-${type}`).checked = true;
    // A category's type stays fixed once it exists: its transactions depend on it.
    document.getElementById('cat-type-group').hidden = Boolean(cat);
    document.getElementById('cat-name').value = cat ? cat.name : '';
    document.getElementById('cat-examples').value = categoryExamples(cat);
    const color = cat ? cat.color : '#8b5cf6';
    setColorPicker('cat-color', color);
    tintIconPicker('cat-icon', color);
    document.getElementById(cat && cat.priority === 'want' ? 'cat-priority-want' : 'cat-priority-need').checked = true;
    buildIconPicker(document.getElementById('cat-icon'), CATEGORY_ICONS);
    setIconPicker('cat-icon', cat ? cat.icon : 'fa-solid fa-cart-shopping');
    document.getElementById('cat-limit').value = cat && state.budgets[cat.id] ? state.budgets[cat.id] : '';
    document.getElementById('btn-delete-cat').hidden = !cat;
    syncCatModalFields();
    catModal.classList.add('active');
}

document.getElementById('btn-delete-cat').addEventListener('click', async () => {
    if (editingCatId && await deleteCategory(editingCatId)) closeCatModal();
});

function closeCatModal() {
    catModal.classList.remove('active');
    editingCatId = null;
}

openCatModalBtn.addEventListener('click', () => openCatModal());
closeCatModalBtn.addEventListener('click', closeCatModal);
cancelCatModalBtn.addEventListener('click', closeCatModal);

// Dismiss any open modal by clicking its backdrop or pressing Escape.
[txModal, catModal].forEach(overlay => {
    overlay.addEventListener('click', (e) => {
        if (e.target === overlay) {
            overlay === txModal ? closeTxModal() : closeCatModal();
        }
    });
});

document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
        if (txModal.classList.contains('active')) closeTxModal();
        if (catModal.classList.contains('active')) closeCatModal();
    }
});

document.getElementById('category-form').addEventListener('submit', (e) => {
    e.preventDefault();

    const type = document.querySelector('input[name="cat-type"]:checked').value;
    const priorityRadio = document.querySelector('input[name="cat-priority"]:checked');
    const priority = type === 'expense' && priorityRadio ? priorityRadio.value : 'need';
    const name = document.getElementById('cat-name').value.trim();
    const examples = document.getElementById('cat-examples').value.trim();
    const color = catColorInput.value;
    const icon = getIconPicker('cat-icon');
    const limit = parseFloat(document.getElementById('cat-limit').value);

    if (!name) {
        showToast("Please enter a category name", "danger");
        return;
    }

    let cat = editingCatId ? state.categories.find(c => c.id === editingCatId) : null;
    if (cat) {
        Object.assign(cat, { name, color, icon, priority: cat.type === 'expense' ? priority : cat.priority });
    } else {
        cat = { id: makeId('cat'), name, type, color, icon, priority };
        state.categories.push(cat);
    }
    // Keep only wording that differs from the built-in examples, so improved
    // built-in examples still reach categories the user never reworded.
    if (examples === (CATEGORY_EXAMPLES[cat.id] || '')) delete cat.examples;
    else cat.examples = examples;
    if (cat.type === 'expense') {
        if (limit > 0) state.budgets[cat.id] = limit;
        else delete state.budgets[cat.id];
    }

    const wasEditing = Boolean(editingCatId);
    saveData();
    closeCatModal();
    renderCategoriesManager();
    renderBudgetsManager();
    populateDropdowns();
    updateDashboard();
    showToast(wasEditing ? "Category saved" : "Category created", "success");
});

// --- Backup Management & Restore (JSON File Support) ---
document.getElementById('btn-export-data').addEventListener('click', () => {
    const dataStr = "data:text/json;charset=utf-8," + encodeURIComponent(JSON.stringify(state));
    const downloadAnchor = document.createElement('a');
    downloadAnchor.setAttribute("href", dataStr);
    downloadAnchor.setAttribute("download", `steady_backup_${new Date().toISOString().split('T')[0]}.json`);
    document.body.appendChild(downloadAnchor);
    downloadAnchor.click();
    downloadAnchor.remove();
    showToast("Data exported successfully", "success");
});

document.getElementById('import-file-input').addEventListener('change', (e) => {
    const file = e.target.files[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = function(evt) {
        try {
            const imported = JSON.parse(evt.target.result);
            if (imported.transactions && imported.categories) {
                state = imported;
                migrateState();
                snapshotNetWorth();
                saveData();
                showToast("Database restored successfully!", "success");

                // Refresh App states
                switchToTab('dashboard');
                populateDropdowns();
            } else {
                showToast("Invalid backup file format.", "danger");
            }
        } catch (err) {
            showToast("Error parsing file. Ensure it is a valid budget database backup.", "danger");
        }
    };
    reader.readAsText(file);
    e.target.value = '';
});

document.getElementById('btn-reset-data').addEventListener('click', async () => {
    const ok = await confirmDialog({
        title: "Clear all data?",
        message: "This permanently deletes ALL your data — transactions, categories, budgets, accounts, transfers, income sources, bills, quick-adds, debts, money held for others, goals, investments and reviews. This cannot be undone.",
        confirmLabel: "Clear All Data"
    });
    if (ok) {
        localStorage.removeItem('96orge_budget_state');
        state = {
            transactions: [],
            categories: [...DEFAULT_CATEGORIES],
            budgets: {},
            incomeSources: [],
            recurringExpenses: [],
            quickAdds: [],
            debts: [],
            held: [],
            goals: [],
            investments: { holdings: [], activity: [] },
            accounts: [],
            transfers: [],
            reviews: [],
            netWorthHistory: [],
            settings: { ...DEFAULT_SETTINGS, activityDays: [] }
        };
        saveData();
        showToast("Workspace database reset", "warning");

        // Reload views
        switchToTab('dashboard');
        populateDropdowns();
    }
});

// --- CSV export ---
function csvCell(v) {
    const s = v === null || v === undefined ? '' : String(v);
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function csvDownload(filename, rows) {
    const body = rows.map(r => r.map(csvCell).join(',')).join('\r\n');
    const a = document.createElement('a');
    a.href = 'data:text/csv;charset=utf-8,' + encodeURIComponent(body);
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
}

document.getElementById('btn-export-transactions-csv').addEventListener('click', () => {
    const rows = [['Date', 'Type', 'Category', 'Title', 'Amount', 'Account', 'Notes']];
    [...state.transactions]
        .sort((a, b) => new Date(a.date) - new Date(b.date))
        .forEach(tx => {
            const acc = state.accounts.find(x => x.id === tx.accountId);
            rows.push([tx.date, tx.type, catById(tx.categoryId).name, tx.title, tx.amount,
                       acc ? acc.name : '', tx.notes || '']);
        });
    csvDownload(`steady_transactions_${todayISO()}.csv`, rows);
    showToast('Transactions exported to CSV', 'success');
});

document.getElementById('btn-export-investments-csv').addEventListener('click', () => {
    const rows = [['Date', 'Holding', 'Ticker', 'Type', 'Units', 'Price', 'Amount', 'Fee', 'RealizedPL', 'Currency']];
    [...state.investments.activity]
        .sort((a, b) => new Date(a.date) - new Date(b.date))
        .forEach(act => {
            const h = state.investments.holdings.find(x => x.id === act.holdingId) || {};
            rows.push([act.date, h.name || '', h.ticker || '', act.type, act.units, act.pricePerUnit,
                       act.amount, act.fee || 0, Math.round(act.realizedPL || 0), h.currency || 'NGN']);
        });
    csvDownload(`steady_investments_${todayISO()}.csv`, rows);
    showToast('Investment activity exported to CSV', 'success');
});

// --- Toast notification utility ---
function showToast(message, type = 'success') {
    const container = document.getElementById('toast-container');
    const toast = document.createElement('div');
    toast.className = `toast toast-${type}`;
    
    let icon = 'fa-circle-check';
    if (type === 'danger') icon = 'fa-triangle-exclamation';
    if (type === 'warning') icon = 'fa-circle-exclamation';

    toast.innerHTML = `
        <i class="fa-solid ${icon}" aria-hidden="true"></i>
        <span>${escapeHtml(message)}</span>
    `;

    container.appendChild(toast);

    setTimeout(() => {
        if (!prefersReducedMotion) {
            toast.style.transition = 'opacity 0.4s ease, transform 0.4s ease';
            toast.style.opacity = '0';
            toast.style.transform = 'translateY(10px)';
        }
        setTimeout(() => toast.remove(), prefersReducedMotion ? 0 : 400);
    }, 3500);
}

function escapeHtml(text) {
    if (!text) return '';
    return text
        .toString()
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#039;");
}

// --- Branded confirmation dialog (replaces native confirm() for destructive actions) ---
const confirmModal = document.getElementById('confirm-modal');
const confirmModalTitle = document.getElementById('confirm-modal-title');
const confirmModalMessage = document.getElementById('confirm-modal-message');
const confirmModalCheckboxRow = document.getElementById('confirm-modal-checkbox-row');
const confirmModalCheckbox = document.getElementById('confirm-modal-checkbox');
const confirmModalCheckboxLabel = document.getElementById('confirm-modal-checkbox-label');
const confirmModalOkBtn = document.getElementById('btn-confirm-modal-ok');
const confirmModalCancelBtn = document.getElementById('btn-confirm-modal-cancel');
const confirmModalCloseBtn = document.getElementById('btn-confirm-modal-close');

// Resolves to `true`/`false`, or to `{ confirmed, checked }` when `checkboxLabel` is used
// (e.g. "also delete the N linked transactions" alongside the main delete decision).
function confirmDialog({ title = 'Are you sure?', message, confirmLabel = 'Delete', checkboxLabel = null, checkboxDefault = false } = {}) {
    return new Promise((resolve) => {
        confirmModalTitle.textContent = title;
        confirmModalMessage.textContent = message;
        confirmModalOkBtn.textContent = confirmLabel;

        confirmModalCheckboxRow.hidden = !checkboxLabel;
        if (checkboxLabel) {
            confirmModalCheckboxLabel.textContent = checkboxLabel;
            confirmModalCheckbox.checked = checkboxDefault;
        }

        function finish(confirmed) {
            confirmModal.classList.remove('active');
            confirmModalOkBtn.removeEventListener('click', onOk);
            confirmModalCancelBtn.removeEventListener('click', onCancel);
            confirmModalCloseBtn.removeEventListener('click', onCancel);
            resolve(checkboxLabel ? { confirmed, checked: confirmed && confirmModalCheckbox.checked } : confirmed);
        }
        function onOk() { finish(true); }
        function onCancel() { finish(false); }

        confirmModalOkBtn.addEventListener('click', onOk);
        confirmModalCancelBtn.addEventListener('click', onCancel);
        confirmModalCloseBtn.addEventListener('click', onCancel);
        confirmModal.classList.add('active');
    });
}

// --- Inline form validity guard: disables a modal's primary button until its
// required fields are filled, and shows why inline, instead of letting the user
// submit and only then finding out via a toast. ---
function refreshFormValidity(form) {
    const submitBtn = form.querySelector('.modal-actions button[type="submit"]');
    if (!submitBtn) return;

    let hint = form.querySelector('.form-validity-hint');
    if (!hint) {
        hint = document.createElement('p');
        hint.className = 'form-validity-hint';
        hint.setAttribute('aria-live', 'polite');
        hint.innerHTML = '<i class="fa-solid fa-circle-exclamation" aria-hidden="true"></i><span></span>';
        // Inside the footer, so the reason stays next to the disabled button even when the footer is sticky.
        form.querySelector('.modal-actions').prepend(hint);
    }

    const valid = form.checkValidity();
    submitBtn.disabled = !valid;
    hint.classList.toggle('visible', !valid);
    if (!valid) {
        const invalidField = form.querySelector(':invalid');
        hint.querySelector('span').textContent = invalidField?.validationMessage || 'Fill in all required fields to continue.';
    }
}

function initFormValidityGuards() {
    document.querySelectorAll('.modal-overlay form').forEach(refreshFormValidity);

    document.addEventListener('input', (e) => {
        const form = e.target.closest('.modal-overlay form');
        if (form) refreshFormValidity(form);
    });
    document.addEventListener('change', (e) => {
        const form = e.target.closest('.modal-overlay form');
        if (form) refreshFormValidity(form);
    });

    // Forms are populated by JS right as their modal opens, so re-check validity
    // at that moment too (not just on the user's next keystroke).
    document.querySelectorAll('.modal-overlay').forEach((overlay) => {
        const form = overlay.querySelector('form');
        if (!form) return;
        new MutationObserver(() => {
            if (overlay.classList.contains('active')) refreshFormValidity(form);
        }).observe(overlay, { attributes: true, attributeFilter: ['class'] });
    });
}
initFormValidityGuards();

// --- Money-movement review step: shows a read-only summary (amount, recipient,
// date) before the final confirming click, instead of saving on the first
// click (button-hierarchy skill's finance rules). ---
function enterMoneyReview(form, rows) {
    let panel = form.querySelector('.review-panel');
    if (!panel) {
        panel = document.createElement('div');
        panel.className = 'review-panel';
        form.querySelector('.modal-actions').insertAdjacentElement('beforebegin', panel);
    }
    panel.innerHTML = rows.map(r => `
        <div class="review-row${r.emphasis ? ' review-row-emphasis' : ''}">
            <span class="review-row-label">${escapeHtml(r.label)}</span>
            <span class="review-row-value">${escapeHtml(r.value)}</span>
        </div>
    `).join('') + '<button type="button" class="btn btn-text review-back-btn">Edit details</button>';
    panel.querySelector('.review-back-btn').addEventListener('click', () => exitMoneyReview(form));

    Array.from(form.children).forEach((child) => {
        if (child === panel || child.classList.contains('modal-actions') || child.hidden) return;
        child.hidden = true;
        child.dataset.reviewHidden = '1';
    });
    panel.hidden = false;
    form.classList.add('reviewing');

    const submitBtn = form.querySelector('.modal-actions button[type="submit"]');
    submitBtn.dataset.defaultLabel = submitBtn.dataset.defaultLabel || submitBtn.textContent;
    submitBtn.textContent = submitBtn.dataset.confirmLabel || 'Confirm';
}

function exitMoneyReview(form) {
    const panel = form.querySelector('.review-panel');
    form.querySelectorAll(':scope > [data-review-hidden]').forEach((child) => {
        child.hidden = false;
        delete child.dataset.reviewHidden;
    });
    if (panel) panel.hidden = true;
    form.classList.remove('reviewing');
    const submitBtn = form.querySelector('.modal-actions button[type="submit"]');
    if (submitBtn?.dataset.defaultLabel) submitBtn.textContent = submitBtn.dataset.defaultLabel;
    refreshFormValidity(form);
}

// ============================================================================
//  Habit tools — recurring income, quick-add, needs vs wants, debt tracking
// ============================================================================

// --- Shared helpers ---
function placeholder(icon, text) {
    return `<div class="no-data-placeholder"><i class="fa-solid ${icon}"></i><p>${text}</p></div>`;
}

function catById(id) {
    return state.categories.find(c => c.id === id) ||
        { name: 'Uncategorised', color: '#64748b', icon: 'fa-solid fa-circle-nodes', priority: 'need' };
}

function fillCategorySelect(select, type, selectedId) {
    if (!select) return;
    select.innerHTML = '';
    state.categories.filter(c => c.type === type).forEach(cat => {
        const opt = document.createElement('option');
        opt.value = cat.id;
        opt.textContent = cat.name;
        select.appendChild(opt);
    });
    if (selectedId) select.value = selectedId;
}

function daysUntil(dateStr) {
    return Math.ceil((new Date(dateStr) - new Date()) / 86400000);
}

function shortDate(dateStr) {
    return new Date(dateStr).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

// --- Cash accounts & net worth ---
function accountById(id) {
    return state.accounts.find(a => a.id === id) || null;
}

function accountBalance(acc) {
    const txBalance = state.transactions.reduce((sum, tx) => {
        if (tx.accountId !== acc.id) return sum;
        return sum + (tx.type === 'income' ? tx.amount : -tx.amount);
    }, acc.openingBalance || 0);
    // Transfers live outside state.transactions so moving money between
    // accounts never counts as real income/expense (savings rate, needs vs
    // wants, etc. all read state.transactions only, so they stay accurate).
    return state.transfers.reduce((sum, t) => {
        if (t.fromAccountId === acc.id) return sum - t.amount;
        if (t.toAccountId === acc.id) return sum + t.amount;
        return sum;
    }, txBalance) + state.held.reduce((sum, p) =>
        // Other people's money is in the account too, so the balance matches the bank.
        sum + p.entries.reduce((s, e) => s + (e.accountId === acc.id && !e.preCounted ? heldSigned(e) : 0), 0), 0);
}

function fillAccountSelect(select, selectedId) {
    if (!select) return;
    const prev = select.value;
    select.innerHTML = '<option value="">No account</option>';
    state.accounts.filter(a => !a.archived).forEach(acc => {
        const opt = document.createElement('option');
        opt.value = acc.id;
        opt.textContent = acc.name;
        select.appendChild(opt);
    });
    const want = selectedId !== undefined ? selectedId : (prev || state.settings.primaryAccountId || '');
    if (Array.from(select.options).some(o => o.value === want)) select.value = want;
}

// Account pickers are only useful once at least one account exists — hide the
// rows entirely otherwise so the modals stay uncluttered for non-account users.
function syncAccountFieldVisibility() {
    const show = state.accounts.some(a => !a.archived);
    document.querySelectorAll('[data-account-field]').forEach(el => { el.hidden = !show; });
}

function netWorthBreakdown() {
    const cash = state.accounts.filter(a => !a.archived).reduce((s, a) => s + accountBalance(a), 0);
    const invest = portfolioTotals().valueN;
    const savings = state.goals.filter(g => g.status === 'active').reduce((s, g) => s + g.savedAmount, 0);
    const owedToMe = state.debts.filter(d => d.kind === 'owedToMe' && d.status === 'active')
        .reduce((s, d) => s + debtRemaining(d), 0);
    const iOwe = state.debts.filter(d => d.kind === 'iOwe' && d.status === 'active')
        .reduce((s, d) => s + debtRemaining(d), 0);
    const held = heldInCash(); // part of `cash`, but not yours
    return { cash, held, invest, savings, owedToMe, iOwe, total: cash - held + invest + savings + owedToMe - iOwe };
}

function netWorth() {
    return netWorthBreakdown().total;
}

// The value stored at the most recent month *before* the current one.
function previousNetWorthSnapshot() {
    const current = monthKey(new Date());
    const past = state.netWorthHistory.filter(s => s.month < current).sort((a, b) => a.month.localeCompare(b.month));
    return past.length ? past[past.length - 1].value : null;
}

// Record this month's net worth once per month (called at bootstrap).
function snapshotNetWorth() {
    const key = monthKey(new Date());
    const existing = state.netWorthHistory.find(s => s.month === key);
    const value = netWorth();
    if (existing) existing.value = value;
    else state.netWorthHistory.push({ month: key, value });
    state.netWorthHistory.sort((a, b) => a.month.localeCompare(b.month));
    if (state.netWorthHistory.length > 24) {
        state.netWorthHistory = state.netWorthHistory.slice(-24);
    }
}

// --- Recurring income: schedule maths ---
const CADENCE_DAYS = { weekly: 7, biweekly: 14 };
const CADENCE_LABEL = { monthly: 'Monthly', biweekly: 'Every 2 weeks', weekly: 'Weekly' };

function nextExpectedDate(source) {
    const from = source.lastLoggedDate || source.startDate || todayISO();
    const d = new Date(from);
    if (source.lastLoggedDate) {
        if (source.cadence === 'monthly') d.setMonth(d.getMonth() + 1);
        else d.setDate(d.getDate() + (CADENCE_DAYS[source.cadence] || 30));
    }
    return d;
}

function sourceComplete(source) {
    if (!source.endDate) return false;
    const end = new Date(source.endDate);
    return new Date() > end && nextExpectedDate(source) > end;
}

function isIncomeDue(source) {
    if (source.active === false) return false;
    const next = nextExpectedDate(source);
    if (source.endDate && next > new Date(source.endDate)) return false;
    return todayISO() >= next.toISOString().split('T')[0];
}

function incomeSourceMeta(source) {
    const cat = catById(source.categoryId);
    const next = nextExpectedDate(source);
    const complete = sourceComplete(source);
    const due = !complete && isIncomeDue(source);
    let endingSoon = false;
    if (source.endDate && !complete) {
        const d = daysUntil(source.endDate);
        endingSoon = d > 0 && d <= 60;
    }
    return { cat, next, nextStr: shortDate(next), complete, due, endingSoon };
}

// --- Dashboard widget: Coming Up (due recurring income + due bills) ---
function renderComingUpWidget() {
    const box = document.getElementById('dashboard-comingup');
    if (!box) return;

    if (state.incomeSources.length === 0 && state.recurringExpenses.length === 0) {
        box.innerHTML = placeholder('fa-calendar-check',
            "Add recurring income and bills in Income & Recurring to see what's coming up.");
        return;
    }

    const items = [];
    state.incomeSources.forEach(s => {
        const m = incomeSourceMeta(s);
        if (m.due || m.endingSoon) items.push({ kind: 'income', s, m });
    });
    state.recurringExpenses.forEach(s => {
        const m = incomeSourceMeta(s);
        if (m.due) items.push({ kind: 'bill', s, m });
    });

    if (items.length === 0) {
        box.innerHTML = placeholder('fa-circle-check', "Nothing due right now — you're caught up.");
        return;
    }

    items.sort((a, b) => a.m.next - b.m.next);
    box.innerHTML = '';
    items.forEach(({ kind, s, m }) => {
        const overdueDays = kind === 'bill' ? -daysUntil(m.next.toISOString().split('T')[0]) : 0;
        const sign = kind === 'income' ? '+' : '−';
        const amtClass = kind === 'income' ? 'text-success' : 'text-danger';
        const item = document.createElement('div');
        item.className = 'income-due-item';
        item.innerHTML = `
            <div class="income-due-info">
                <span class="income-due-name">
                    <span class="category-dot" style="background-color:${m.cat.color}"></span>
                    ${escapeHtml(s.name)}
                </span>
                <span class="income-due-sub">
                    ${kind === 'income'
                        ? (m.due ? `Income due since ${m.nextStr}` : `Next: ${m.nextStr}`)
                        : (overdueDays > 0 ? `<span class="text-danger">Overdue ${overdueDays}d</span> &bull; ${m.nextStr}` : `Bill due ${m.nextStr}`)}
                    ${m.endingSoon ? ` &bull; ends ${new Date(s.endDate).toLocaleDateString('en-US', { month: 'short', year: 'numeric' })}` : ''}
                </span>
            </div>
            <div class="income-due-action">
                <span class="income-due-amount ${amtClass}">${sign}${formatNaira(s.amount)}</span>
                ${m.due ? `<button class="btn btn-outline btn-sm" onclick="${kind === 'income' ? `openLogPaymentModal('${s.id}')` : `logRecurringExpense('${s.id}')`}"><i class="fa-solid fa-check"></i> Log</button>` : ''}
            </div>
        `;
        box.appendChild(item);
    });
}

// --- Income & Recurring view ---
function renderIncomeView() {
    renderIncomeSourcesList();
    renderRecurringExpensesList();
    renderQuickAddsManager();
    renderSubscriptions();
}

function renderIncomeSourcesList() {
    const box = document.getElementById('income-sources-list');
    if (!box) return;
    box.innerHTML = '';

    if (state.incomeSources.length === 0) {
        box.innerHTML = placeholder('fa-money-bill-trend-up', 'No income sources yet. Add one to start logging payments.');
        return;
    }

    state.incomeSources.forEach(s => {
        const m = incomeSourceMeta(s);
        const card = document.createElement('div');
        card.className = 'income-source-card glass-card' + (m.complete ? ' is-complete' : '');
        card.innerHTML = `
            <div class="income-source-head">
                <div class="income-source-icon" style="background:${m.cat.color}15;color:${m.cat.color}">
                    <i class="${m.cat.icon}"></i>
                </div>
                <div class="income-source-title">
                    <span class="income-source-name">${escapeHtml(s.name)}</span>
                    <span class="income-source-meta">${CADENCE_LABEL[s.cadence] || s.cadence} &bull; ${escapeHtml(m.cat.name)}</span>
                </div>
                <span class="income-source-amount">${formatNaira(s.amount)}</span>
            </div>
            <div class="income-source-sub">
                ${m.complete
                    ? `<span class="pill pill-muted">Completed</span>`
                    : m.due
                        ? `<span class="pill pill-due">Payment due</span> since ${m.nextStr}`
                        : `Next expected ${m.nextStr}`}
                ${s.endDate && !m.complete ? ` &bull; runs to ${new Date(s.endDate).toLocaleDateString('en-US', { month: 'short', year: 'numeric' })}` : ''}
            </div>
            <div class="income-source-actions">
                ${m.complete ? '' : `<button class="btn btn-outline btn-sm" onclick="openLogPaymentModal('${s.id}')"><i class="fa-solid fa-check"></i> Log Payment</button>`}
                <button class="btn btn-text btn-sm" onclick="openIncomeSourceModal('${s.id}')"><i class="fa-solid fa-pen"></i> Edit</button>
                <button class="btn-action btn-action-delete" onclick="deleteIncomeSource('${s.id}')" title="Delete"><i class="fa-solid fa-trash-can"></i></button>
            </div>
        `;
        box.appendChild(card);
    });
}

const incomeSourceModal = document.getElementById('income-source-modal');
let editingSourceId = null;

function openIncomeSourceModal(id = null) {
    const src = id ? state.incomeSources.find(s => s.id === id) : null;
    editingSourceId = src ? src.id : null;
    document.getElementById('income-source-modal-title').textContent = src ? 'Edit Income Source' : 'Add Income Source';
    fillCategorySelect(document.getElementById('src-category'), 'income', src ? src.categoryId : 'cat-salary');
    document.getElementById('src-name').value = src ? src.name : '';
    document.getElementById('src-amount').value = src ? src.amount : '';
    document.getElementById('src-cadence').value = src ? src.cadence : 'monthly';
    document.getElementById('src-start').value = src ? src.startDate : todayISO();
    document.getElementById('src-end').value = src && src.endDate ? src.endDate : '';
    document.getElementById('src-notes').value = src ? (src.notes || '') : '';
    fillAccountSelect(document.getElementById('src-account'), src ? (src.accountId || '') : undefined);
    syncAccountFieldVisibility();
    incomeSourceModal.classList.add('active');
}
window.openIncomeSourceModal = openIncomeSourceModal;

function closeIncomeSourceModal() {
    incomeSourceModal.classList.remove('active');
    editingSourceId = null;
}

document.getElementById('income-source-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const name = document.getElementById('src-name').value.trim();
    const categoryId = document.getElementById('src-category').value;
    const amount = parseFloat(document.getElementById('src-amount').value);
    const cadence = document.getElementById('src-cadence').value;
    const startDate = document.getElementById('src-start').value;
    const endDate = document.getElementById('src-end').value || null;
    const accountId = document.getElementById('src-account').value || null;
    const notes = document.getElementById('src-notes').value.trim();

    if (!name || isNaN(amount) || amount <= 0 || !categoryId || !startDate) {
        showToast('Fill in name, amount, category and start date', 'danger');
        return;
    }
    if (endDate && endDate < startDate) {
        showToast('End date must be after the start date', 'danger');
        return;
    }

    if (editingSourceId) {
        const s = state.incomeSources.find(x => x.id === editingSourceId);
        if (s) Object.assign(s, { name, categoryId, amount, cadence, startDate, endDate, accountId, notes });
    } else {
        state.incomeSources.push({
            id: makeId('src'), name, categoryId, amount, cadence,
            startDate, endDate, lastLoggedDate: null, active: true, accountId, notes
        });
    }
    saveData();
    closeIncomeSourceModal();
    renderIncomeView();
    updateDashboard();
    showToast('Income source saved', 'success');
});

window.deleteIncomeSource = async function(id) {
    if (!await confirmDialog({ message: 'Delete this income source? Payments already logged as transactions stay.' })) return;
    state.incomeSources = state.incomeSources.filter(s => s.id !== id);
    saveData();
    renderIncomeView();
    updateDashboard();
    showToast('Income source removed', 'success');
};

// --- Recurring expenses / bills ---
function renderRecurringExpensesList() {
    const box = document.getElementById('recurring-expenses-list');
    if (!box) return;
    box.innerHTML = '';

    if (state.recurringExpenses.length === 0) {
        box.innerHTML = placeholder('fa-file-invoice-dollar', 'No bills yet. Add rent, DSTV or a data plan to log them with one tap.');
        return;
    }

    state.recurringExpenses.forEach(b => {
        const m = incomeSourceMeta(b);
        const overdueDays = m.due ? -daysUntil(m.next.toISOString().split('T')[0]) : 0;
        const acc = b.accountId ? accountById(b.accountId) : null;
        const card = document.createElement('div');
        card.className = 'income-source-card glass-card';
        card.innerHTML = `
            <div class="income-source-head">
                <div class="income-source-icon" style="background:${m.cat.color}15;color:${m.cat.color}">
                    <i class="${m.cat.icon}"></i>
                </div>
                <div class="income-source-title">
                    <span class="income-source-name">${escapeHtml(b.name)}</span>
                    <span class="income-source-meta">${CADENCE_LABEL[b.cadence] || b.cadence} &bull; ${escapeHtml(m.cat.name)}${acc ? ` &bull; ${escapeHtml(acc.name)}` : ''}</span>
                </div>
                <span class="income-source-amount income-source-amount-bill">${formatNaira(b.amount)}</span>
            </div>
            <div class="income-source-sub">
                ${m.due
                    ? (overdueDays > 0 ? `<span class="pill pill-due">Overdue ${overdueDays}d</span> &bull; ${m.nextStr}` : `<span class="pill pill-due">Due</span> ${m.nextStr}`)
                    : `Next due ${m.nextStr}`}
            </div>
            <div class="income-source-actions">
                <button class="btn btn-outline btn-sm" onclick="logRecurringExpense('${b.id}')"><i class="fa-solid fa-check"></i> Log Payment</button>
                <button class="btn btn-text btn-sm" onclick="openRecurringExpenseModal('${b.id}')"><i class="fa-solid fa-pen"></i> Edit</button>
                <button class="btn-action btn-action-delete" onclick="deleteRecurringExpense('${b.id}')" title="Delete"><i class="fa-solid fa-trash-can"></i></button>
            </div>
        `;
        box.appendChild(card);
    });
}

window.logRecurringExpense = function(id) {
    const b = state.recurringExpenses.find(x => x.id === id);
    if (!b) return;
    state.transactions.push({
        id: makeId('tx'), title: b.name, type: 'expense', amount: b.amount,
        categoryId: b.categoryId, date: todayISO(), notes: 'Recurring bill',
        accountId: b.accountId || null, billId: b.id
    });
    b.lastLoggedDate = todayISO();
    touchStreak();
    saveData();
    updateDashboard();
    if (document.getElementById('view-income').classList.contains('active')) renderIncomeView();
    if (document.getElementById('view-transactions').classList.contains('active')) renderTransactionsList();
    showToast(`${b.name}: ${formatNaira(b.amount)} logged`, 'success');
};

window.deleteRecurringExpense = async function(id) {
    if (!await confirmDialog({ message: 'Delete this bill? Payments already logged as transactions stay.' })) return;
    state.recurringExpenses = state.recurringExpenses.filter(b => b.id !== id);
    saveData();
    renderIncomeView();
    updateDashboard();
    showToast('Bill removed', 'success');
};

const recurringExpenseModal = document.getElementById('recurring-expense-modal');
let editingBillId = null;

function openRecurringExpenseModal(id = null, prefill = null) {
    const b = id ? state.recurringExpenses.find(x => x.id === id) : null;
    editingBillId = b ? b.id : null;
    const src = b || prefill || {};
    document.getElementById('recurring-expense-modal-title').textContent = b ? 'Edit Bill' : 'Add Bill';
    fillCategorySelect(document.getElementById('rx-category'), 'expense', src.categoryId || 'cat-housing');
    fillAccountSelect(document.getElementById('rx-account'), b ? (b.accountId || '') : undefined);
    document.getElementById('rx-name').value = src.name || '';
    document.getElementById('rx-amount').value = src.amount != null ? Math.round(src.amount) : '';
    document.getElementById('rx-cadence').value = src.cadence || 'monthly';
    document.getElementById('rx-start').value = src.startDate || todayISO();
    document.getElementById('rx-end').value = src.endDate || '';
    document.getElementById('rx-notes').value = src.notes || '';
    syncAccountFieldVisibility();
    recurringExpenseModal.classList.add('active');
}
window.openRecurringExpenseModal = openRecurringExpenseModal;

function closeRecurringExpenseModal() {
    recurringExpenseModal.classList.remove('active');
    editingBillId = null;
}

document.getElementById('recurring-expense-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const name = document.getElementById('rx-name').value.trim();
    const categoryId = document.getElementById('rx-category').value;
    const amount = parseFloat(document.getElementById('rx-amount').value);
    const cadence = document.getElementById('rx-cadence').value;
    const startDate = document.getElementById('rx-start').value;
    const endDate = document.getElementById('rx-end').value || null;
    const accountId = document.getElementById('rx-account').value || null;
    const notes = document.getElementById('rx-notes').value.trim();

    if (!name || isNaN(amount) || amount <= 0 || !categoryId || !startDate) {
        showToast('Fill in name, amount, category and start date', 'danger');
        return;
    }
    if (endDate && endDate < startDate) {
        showToast('End date must be after the start date', 'danger');
        return;
    }

    if (editingBillId) {
        const b = state.recurringExpenses.find(x => x.id === editingBillId);
        if (b) Object.assign(b, { name, categoryId, amount, cadence, startDate, endDate, accountId, notes });
    } else {
        state.recurringExpenses.push({
            id: makeId('rx'), name, categoryId, amount, cadence,
            startDate, endDate, lastLoggedDate: null, active: true, accountId, notes
        });
    }
    saveData();
    closeRecurringExpenseModal();
    renderIncomeView();
    updateDashboard();
    showToast('Bill saved', 'success');
});

// --- Log payment modal ---
const logPaymentModal = document.getElementById('log-payment-modal');
let payingSourceId = null;

function openLogPaymentModal(id) {
    const src = state.incomeSources.find(s => s.id === id);
    if (!src) return;
    payingSourceId = id;
    exitMoneyReview(document.getElementById('log-payment-form'));
    document.getElementById('log-payment-title').textContent = `Log payment — ${src.name}`;
    document.getElementById('pay-amount').value = src.amount;
    document.getElementById('pay-date').value = todayISO();
    document.getElementById('pay-note').value = '';
    fillAccountSelect(document.getElementById('pay-account'), src.accountId || undefined);
    syncAccountFieldVisibility();
    logPaymentModal.classList.add('active');
}
window.openLogPaymentModal = openLogPaymentModal;

function closeLogPaymentModal() {
    logPaymentModal.classList.remove('active');
    payingSourceId = null;
}

document.getElementById('log-payment-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const form = e.target;
    const src = state.incomeSources.find(s => s.id === payingSourceId);
    if (!src) return;
    const amount = parseFloat(document.getElementById('pay-amount').value);
    const date = document.getElementById('pay-date').value;
    const note = document.getElementById('pay-note').value.trim();
    const accountId = document.getElementById('pay-account').value || null;

    if (isNaN(amount) || amount <= 0 || !date) {
        showToast('Enter a valid amount and date', 'danger');
        return;
    }

    if (!form.classList.contains('reviewing')) {
        enterMoneyReview(form, [
            { label: 'Source', value: src.name },
            { label: 'Amount', value: formatNaira(amount), emphasis: true },
            { label: 'Date', value: shortDate(date) },
        ]);
        return;
    }
    exitMoneyReview(form);

    state.transactions.push({
        id: makeId('tx'), title: src.name, type: 'income', amount,
        categoryId: src.categoryId, date, notes: note, sourceId: src.id, accountId
    });
    src.lastLoggedDate = date;
    touchStreak();
    saveData();
    closeLogPaymentModal();
    updateDashboard();
    if (document.getElementById('view-transactions').classList.contains('active')) renderTransactionsList();
    showToast(`${formatNaira(amount)} added to income`, 'success');

    // Pay yourself first — offer to move some into active goals.
    maybePromptFundGoals();
});

// --- Quick-add tiles ---
function quickAddTileHtml(qa) {
    const cat = catById(qa.categoryId);
    return `
        <button class="quick-add-tile" onclick="fireQuickAdd('${qa.id}')" title="Log ${escapeHtml(qa.label)} (${formatNaira(qa.amount)})">
            <span class="quick-add-icon" style="background:${cat.color}15;color:${cat.color}"><i class="${qa.icon || cat.icon}"></i></span>
            <span class="quick-add-label">${escapeHtml(qa.label)}</span>
            <span class="quick-add-amount">${qa.type === 'income' ? '+' : '-'}${formatNaira(qa.amount)}</span>
        </button>
    `;
}

function renderQuickAddWidget() {
    const box = document.getElementById('dashboard-quick-add');
    if (!box) return;
    box.innerHTML = state.quickAdds.length === 0
        ? placeholder('fa-bolt', 'No quick-add buttons yet. Create some in Income & Recurring.')
        : state.quickAdds.map(quickAddTileHtml).join('');
}

function renderQuickAddBar() {
    const bar = document.getElementById('transactions-quick-add');
    if (!bar) return;
    bar.innerHTML = state.quickAdds.map(quickAddTileHtml).join('');
    bar.hidden = state.quickAdds.length === 0;
}

window.fireQuickAdd = function(id) {
    const qa = state.quickAdds.find(q => q.id === id);
    if (!qa) return;
    state.transactions.push({
        id: makeId('tx'), title: qa.label, type: qa.type, amount: qa.amount,
        categoryId: qa.categoryId, date: todayISO(), notes: 'Quick add',
        accountId: qa.accountId || state.settings.primaryAccountId || null
    });
    touchStreak();
    saveData();
    updateDashboard();
    if (document.getElementById('view-transactions').classList.contains('active')) renderTransactionsList();
    showToast(`${escapeHtml(qa.label)}: ${qa.type === 'income' ? '+' : '-'}${formatNaira(qa.amount)} logged`, 'success');
};

function renderQuickAddsManager() {
    const box = document.getElementById('quick-adds-list');
    if (!box) return;
    box.innerHTML = '';
    if (state.quickAdds.length === 0) {
        box.innerHTML = placeholder('fa-bolt', 'No quick-add buttons yet.');
        return;
    }
    state.quickAdds.forEach(qa => {
        const cat = catById(qa.categoryId);
        const row = document.createElement('div');
        row.className = 'quick-add-row';
        row.innerHTML = `
            <span class="quick-add-row-icon" style="background:${cat.color}15;color:${cat.color}"><i class="${qa.icon || cat.icon}"></i></span>
            <span class="quick-add-row-title">
                <span class="quick-add-row-label">${escapeHtml(qa.label)}</span>
                <span class="quick-add-row-meta">${qa.type === 'income' ? 'Income' : 'Expense'} &bull; ${escapeHtml(cat.name)}</span>
            </span>
            <span class="quick-add-row-end">
                <span class="quick-add-row-amount">${formatNaira(qa.amount)}</span>
                <button class="btn-action btn-action-edit" onclick="openQuickAddModal('${qa.id}')" title="Edit"><i class="fa-solid fa-pen"></i></button>
                <button class="btn-action btn-action-delete" onclick="deleteQuickAdd('${qa.id}')" title="Delete"><i class="fa-solid fa-trash-can"></i></button>
            </span>
        `;
        box.appendChild(row);
    });
}

const quickAddModal = document.getElementById('quick-add-modal');
let editingQuickAddId = null;

function openQuickAddModal(id = null) {
    const qa = id ? state.quickAdds.find(q => q.id === id) : null;
    editingQuickAddId = qa ? qa.id : null;
    document.getElementById('quick-add-modal-title').textContent = qa ? 'Edit Quick Add' : 'New Quick Add';
    const type = qa ? qa.type : 'expense';
    document.querySelector(`input[name="qa-type"][value="${type}"]`).checked = true;
    fillCategorySelect(document.getElementById('qa-category'), type, qa ? qa.categoryId : null);
    fillAccountSelect(document.getElementById('qa-account'), qa ? (qa.accountId || '') : undefined);
    document.getElementById('qa-label').value = qa ? qa.label : '';
    document.getElementById('qa-amount').value = qa ? qa.amount : '';
    buildIconPicker(document.getElementById('qa-icon'), CATEGORY_ICONS);
    setIconPicker('qa-icon', qa ? (qa.icon || 'fa-solid fa-bolt') : 'fa-solid fa-bolt');
    syncAccountFieldVisibility();
    quickAddModal.classList.add('active');
}
window.openQuickAddModal = openQuickAddModal;

function closeQuickAddModal() {
    quickAddModal.classList.remove('active');
    editingQuickAddId = null;
}

document.querySelectorAll('input[name="qa-type"]').forEach(r => r.addEventListener('change', () => {
    fillCategorySelect(
        document.getElementById('qa-category'),
        document.querySelector('input[name="qa-type"]:checked').value,
        null
    );
}));

document.getElementById('quick-add-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const label = document.getElementById('qa-label').value.trim();
    const type = document.querySelector('input[name="qa-type"]:checked').value;
    const categoryId = document.getElementById('qa-category').value;
    const amount = parseFloat(document.getElementById('qa-amount').value);
    const icon = getIconPicker('qa-icon');
    const accountId = document.getElementById('qa-account').value || null;

    if (!label || !categoryId || isNaN(amount) || amount <= 0) {
        showToast('Fill in label, category and amount', 'danger');
        return;
    }

    if (editingQuickAddId) {
        const qa = state.quickAdds.find(q => q.id === editingQuickAddId);
        if (qa) Object.assign(qa, { label, type, categoryId, amount, icon, accountId });
    } else {
        state.quickAdds.push({ id: makeId('qa'), label, type, categoryId, amount, icon, accountId });
    }
    saveData();
    closeQuickAddModal();
    renderQuickAddsManager();
    updateDashboard();
    renderQuickAddBar();
    showToast('Quick add saved', 'success');
});

window.deleteQuickAdd = async function(id) {
    if (!await confirmDialog({ message: 'Delete this quick add button?' })) return;
    state.quickAdds = state.quickAdds.filter(q => q.id !== id);
    saveData();
    renderQuickAddsManager();
    updateDashboard();
    renderQuickAddBar();
    showToast('Quick add removed', 'success');
};

// --- Needs vs Wants ---
function monthExpensesByPriority() {
    const { year, month } = getActiveMonth();
    let need = 0, want = 0;
    state.transactions.forEach(tx => {
        if (tx.type !== 'expense') return;
        const d = new Date(tx.date);
        if (d.getFullYear() !== year || d.getMonth() !== month) return;
        if (catById(tx.categoryId).priority === 'want') want += tx.amount;
        else need += tx.amount;
    });
    return { need, want, total: need + want };
}

function renderNeedsWantsWidget() {
    const box = document.getElementById('dashboard-needs-wants');
    if (!box) return;

    const { need, want, total } = monthExpensesByPriority();
    if (total === 0) {
        box.innerHTML = placeholder('fa-scale-balanced', 'No spending logged for this month yet.');
        return;
    }

    const wantPct = Math.round((want / total) * 100);
    const needPct = 100 - wantPct;
    const cap = state.settings.wantsMonthlyCap;

    let capLine;
    if (cap && cap > 0) {
        const capPct = Math.round((want / cap) * 100);
        let tone = 'progress-safe';
        let msg = `On track — ${formatNaira(Math.max(0, cap - want))} of your wants budget left.`;
        if (want > cap) {
            tone = 'progress-danger';
            msg = `Over your wants cap by ${formatNaira(want - cap)}. Ease off the extras.`;
        } else if (capPct >= 80) {
            tone = 'progress-warning';
            msg = `Getting close — ${formatNaira(cap - want)} of your wants budget left.`;
        }
        capLine = `
            <div class="nw-cap">
                <div class="nw-cap-row"><span>Wants cap</span><span>${formatNaira(want)} / ${formatNaira(cap)}</span></div>
                <div class="budget-progress-track"><div class="budget-progress-bar ${tone}" style="width:${Math.min(100, capPct)}%"></div></div>
                <p class="nw-cap-msg">${msg}</p>
            </div>`;
    } else {
        capLine = `<p class="nw-cap-msg subtle">Set a monthly wants cap in Budgets to get alerts.</p>`;
    }

    box.innerHTML = `
        <div class="nw-split-bar">
            <div class="nw-seg nw-need" style="width:${needPct}%"></div>
            <div class="nw-seg nw-want" style="width:${wantPct}%"></div>
        </div>
        <div class="nw-legend">
            <span><span class="nw-dot nw-need"></span> Needs ${formatNaira(need)} (${needPct}%)</span>
            <span><span class="nw-dot nw-want"></span> Wants ${formatNaira(want)} (${wantPct}%)</span>
        </div>
        ${capLine}
    `;
}

function syncWantsCapInput() {
    const input = document.getElementById('wants-cap-input');
    if (input) input.value = state.settings.wantsMonthlyCap || '';
}

const wantsCapForm = document.getElementById('wants-cap-form');
if (wantsCapForm) {
    wantsCapForm.addEventListener('submit', (e) => {
        e.preventDefault();
        const val = parseFloat(document.getElementById('wants-cap-input').value);
        state.settings.wantsMonthlyCap = (isNaN(val) || val <= 0) ? null : val;
        saveData();
        document.getElementById('wants-cap-modal').classList.remove('active');
        renderBudgetsManager();
        updateDashboard();
        showToast(state.settings.wantsMonthlyCap ? 'Wants cap saved' : 'Wants cap cleared', 'success');
    });
}

// --- Debt tracker ---
function debtPaid(debt) {
    return debt.payments.reduce((s, p) => s + p.amount, 0);
}

function debtRemaining(debt) {
    return Math.max(0, debt.originalAmount - debtPaid(debt));
}

function debtOverdueDays(d) {
    return d.dueDate ? -daysUntil(d.dueDate) : 0; // positive once past due
}

function debtSideHtml(items, label, verb) {
    if (items.length === 0) return '';
    const total = items.reduce((s, d) => s + debtRemaining(d), 0);
    const withDue = items.filter(d => d.dueDate).sort((a, b) => new Date(a.dueDate) - new Date(b.dueDate));
    const focus = withDue[0] || items.slice().sort((a, b) => debtRemaining(a) - debtRemaining(b))[0];
    const overdue = debtOverdueDays(focus) > 0;
    const pct = Math.round((debtPaid(focus) / focus.originalAmount) * 100);
    const dueLabel = focus.dueDate
        ? (overdue ? `${debtOverdueDays(focus)} day${debtOverdueDays(focus) > 1 ? 's' : ''} overdue`
                   : `due ${new Date(focus.dueDate).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`)
        : '';
    return `
        <div class="debt-side">
            <div class="debt-widget-total">${label} <strong>${formatNaira(total)}</strong> across ${items.length}</div>
            <div class="debt-focus">
                <div class="debt-focus-row">
                    <span>${escapeHtml(focus.name)}${dueLabel ? ` &bull; <span class="${overdue ? 'text-danger' : ''}">${dueLabel}</span>` : ''}</span>
                    <span>${formatNaira(debtRemaining(focus))} ${verb}</span>
                </div>
                <div class="budget-progress-track"><div class="budget-progress-bar ${overdue ? 'progress-danger' : 'progress-safe'}" style="width:${Math.min(100, pct)}%"></div></div>
                <button class="btn btn-outline btn-sm" onclick="openDebtPaymentModal('${focus.id}')"><i class="fa-solid fa-coins"></i> Record Payment</button>
            </div>
        </div>`;
}

function renderDebtWidget() {
    const box = document.getElementById('dashboard-debt-list');
    if (!box) return;

    if (state.debts.length === 0) {
        box.innerHTML = placeholder('fa-hand-holding-dollar', 'No debts or loans tracked. Add what you owe — or what people owe you.');
        return;
    }

    const iOwe = state.debts.filter(d => d.kind === 'iOwe' && d.status === 'active');
    const owedToMe = state.debts.filter(d => d.kind === 'owedToMe' && d.status === 'active');

    if (iOwe.length === 0 && owedToMe.length === 0) {
        box.innerHTML = placeholder('fa-circle-check', 'All debts and loans are settled.');
        return;
    }

    box.innerHTML =
        debtSideHtml(iOwe, 'You owe', 'left') +
        debtSideHtml(owedToMe, 'Owed to you', 'to collect');
}

function renderPeopleRollup() {
    const box = document.getElementById('debts-people-rollup');
    if (!box) return;

    const active = state.debts.filter(d => d.status === 'active' && d.counterparty);
    if (active.length === 0) { box.innerHTML = ''; return; }

    const byPerson = {};
    active.forEach(d => {
        const key = d.counterparty.trim();
        if (!byPerson[key]) byPerson[key] = { net: 0, count: 0 };
        byPerson[key].net += (d.kind === 'owedToMe' ? 1 : -1) * debtRemaining(d);
        byPerson[key].count += 1;
    });

    const rows = Object.entries(byPerson)
        .filter(([, v]) => Math.abs(v.net) > 0.005)
        .sort((a, b) => b[1].net - a[1].net)
        .map(([name, v]) => {
            const owesYou = v.net > 0;
            return `<div class="person-rollup-row">
                <span class="person-rollup-name">${escapeHtml(name)}</span>
                <span class="person-rollup-amount ${owesYou ? 'text-success' : 'text-danger'}">
                    ${owesYou ? 'owes you' : 'you owe'} ${formatNaira(Math.abs(v.net))}
                </span>
                <span class="person-rollup-count">${v.count} item${v.count > 1 ? 's' : ''}</span>
            </div>`;
        }).join('');

    box.innerHTML = rows
        ? `<h3 class="debt-group-title">By Person</h3><div class="person-rollup">${rows}</div>`
        : '';
}

function renderDebtsView() {
    renderPeopleRollup();

    const box = document.getElementById('debts-list');
    if (!box) return;
    box.innerHTML = '';

    if (state.debts.length === 0) {
        box.innerHTML = placeholder('fa-hand-holding-dollar', 'No debts yet. Use “Add Debt” to track money you owe or money you lent out.');
        return;
    }

    const groups = [
        { label: 'I Owe', items: state.debts.filter(d => d.kind === 'iOwe' && d.status === 'active') },
        { label: 'Owed To Me', items: state.debts.filter(d => d.kind === 'owedToMe' && d.status === 'active') },
        { label: 'Settled', items: state.debts.filter(d => d.status === 'settled'), collapsible: true }
    ];

    groups.forEach(g => {
        if (g.items.length === 0) return;
        const section = document.createElement(g.collapsible ? 'details' : 'div');
        section.className = g.collapsible ? 'debt-group debt-group-collapsible' : 'debt-group';
        const titleTag = g.collapsible ? 'summary' : 'h3';
        const chevron = g.collapsible ? '<i class="fa-solid fa-chevron-right debt-group-chevron"></i> ' : '';
        section.innerHTML = `<${titleTag} class="debt-group-title">${chevron}${g.label} <span>${g.items.length}</span></${titleTag}>`;
        g.items.forEach(d => section.appendChild(debtCard(d)));
        box.appendChild(section);
    });
}

function debtCard(d) {
    const paid = debtPaid(d);
    const pct = d.originalAmount > 0 ? Math.round((paid / d.originalAmount) * 100) : 0;
    const settled = d.status === 'settled';

    const history = d.payments.length
        ? d.payments.slice().sort((a, b) => new Date(b.date) - new Date(a.date)).map(p => `
            <li>
                <span>${shortDate(p.date)}</span>
                <span>${formatNaira(p.amount)}</span>
                <span class="debt-hist-note">${escapeHtml(p.note || '')}</span>
            </li>`).join('')
        : '<li class="subtle">No payments recorded yet.</li>';

    const card = document.createElement('div');
    card.className = 'debt-card glass-card' + (settled ? ' is-settled' : '');
    card.innerHTML = `
        <div class="debt-card-head">
            <div>
                <span class="debt-card-name">${escapeHtml(d.name)}</span>
                <span class="debt-card-party">${escapeHtml(d.counterparty || '')}${d.dueDate ? ` &bull; due ${shortDate(d.dueDate)}` : ''}</span>
            </div>
            <span class="debt-card-remaining">${settled ? 'Settled' : formatNaira(debtRemaining(d)) + ' left'}</span>
        </div>
        <div class="budget-progress-track">
            <div class="budget-progress-bar ${settled ? 'progress-safe' : 'progress-warning'}" style="width:${Math.min(100, pct)}%"></div>
        </div>
        <div class="debt-card-sub">${formatNaira(paid)} paid of ${formatNaira(d.originalAmount)} (${pct}%)</div>
        ${d.notes ? `<p class="debt-card-notes">${escapeHtml(d.notes)}</p>` : ''}
        <details class="debt-history">
            <summary>Payment history (${d.payments.length})</summary>
            <ul>${history}</ul>
        </details>
        ${d.kind === 'iOwe' ? `<button type="button" class="btn-text held-move-link" onclick="openHeldMoveModal('${d.id}')">Their money, not a debt? Move to Money I'm Holding</button>` : ''}
        <div class="debt-card-actions">
            ${settled ? `<button class="btn btn-outline btn-sm" onclick="reopenDebt('${d.id}')">Reopen</button>`
                       : `<button class="btn btn-outline btn-sm" onclick="openDebtPaymentModal('${d.id}')"><i class="fa-solid fa-coins"></i> Record Payment</button>`}
            <button class="btn btn-text btn-sm" onclick="openDebtModal('${d.id}')"><i class="fa-solid fa-pen"></i> Edit</button>
            <button class="btn-action btn-action-delete" onclick="deleteDebt('${d.id}')" title="Delete"><i class="fa-solid fa-trash-can"></i></button>
        </div>
    `;
    return card;
}

const debtModal = document.getElementById('debt-modal');
let editingDebtId = null;

function openDebtModal(id = null) {
    const d = id ? state.debts.find(x => x.id === id) : null;
    editingDebtId = d ? d.id : null;
    document.getElementById('debt-modal-title').textContent = d ? 'Edit Debt' : 'Add Debt';
    document.querySelector(`input[name="debt-kind"][value="${d ? d.kind : 'iOwe'}"]`).checked = true;
    document.getElementById('debt-name').value = d ? d.name : '';
    document.getElementById('debt-counterparty').value = d ? (d.counterparty || '') : '';
    const amountInput = document.getElementById('debt-amount');
    amountInput.value = d ? d.originalAmount : '';
    amountInput.disabled = Boolean(d && d.payments.length);
    document.getElementById('debt-created').value = d ? d.createdDate : todayISO();
    document.getElementById('debt-due').value = d && d.dueDate ? d.dueDate : '';
    document.getElementById('debt-notes').value = d ? (d.notes || '') : '';
    debtModal.classList.add('active');
}
window.openDebtModal = openDebtModal;

function closeDebtModal() {
    debtModal.classList.remove('active');
    editingDebtId = null;
    document.getElementById('debt-amount').disabled = false;
}

document.getElementById('debt-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const kind = document.querySelector('input[name="debt-kind"]:checked').value;
    const name = document.getElementById('debt-name').value.trim();
    const counterparty = document.getElementById('debt-counterparty').value.trim();
    const originalAmount = parseFloat(document.getElementById('debt-amount').value);
    const createdDate = document.getElementById('debt-created').value;
    const dueDate = document.getElementById('debt-due').value || null;
    const notes = document.getElementById('debt-notes').value.trim();

    if (!name || isNaN(originalAmount) || originalAmount <= 0 || !createdDate) {
        showToast('Fill in name, amount and date', 'danger');
        return;
    }

    if (editingDebtId) {
        const d = state.debts.find(x => x.id === editingDebtId);
        if (d) {
            d.kind = kind;
            d.name = name;
            d.counterparty = counterparty;
            d.createdDate = createdDate;
            d.dueDate = dueDate;
            d.notes = notes;
            if (!d.payments.length) d.originalAmount = originalAmount;
        }
    } else {
        state.debts.push({
            id: makeId('debt'), name, counterparty, kind, originalAmount,
            createdDate, dueDate, notes, status: 'active', payments: []
        });
    }
    saveData();
    closeDebtModal();
    renderDebtsView();
    updateDashboard();
    showToast('Debt saved', 'success');
});

window.deleteDebt = async function(id) {
    const d = state.debts.find(x => x.id === id);
    if (!d) return;
    const linked = d.payments.filter(p => p.txId).map(p => p.txId);
    let removeTx = false;
    if (linked.length) {
        const result = await confirmDialog({
            title: 'Delete this debt?',
            message: `This debt has ${linked.length} linked transaction(s).`,
            confirmLabel: 'Delete Debt',
            checkboxLabel: `Also delete the ${linked.length} linked transaction(s)`
        });
        if (!result.confirmed) return;
        removeTx = result.checked;
    } else if (!await confirmDialog({ message: 'Delete this debt?' })) {
        return;
    }
    if (removeTx) state.transactions = state.transactions.filter(t => !linked.includes(t.id));
    state.debts = state.debts.filter(x => x.id !== id);
    saveData();
    renderDebtsView();
    updateDashboard();
    if (document.getElementById('view-transactions').classList.contains('active')) renderTransactionsList();
    showToast('Debt removed', 'success');
};

window.reopenDebt = function(id) {
    const d = state.debts.find(x => x.id === id);
    if (!d) return;
    d.status = 'active';
    saveData();
    renderDebtsView();
    updateDashboard();
};

const debtPaymentModal = document.getElementById('debt-payment-modal');
let payingDebtId = null;

function openDebtPaymentModal(id) {
    const d = state.debts.find(x => x.id === id);
    if (!d) return;
    payingDebtId = id;
    exitMoneyReview(document.getElementById('debt-payment-form'));
    const rem = debtRemaining(d);
    document.getElementById('debt-payment-title').textContent = `Record payment — ${d.name}`;
    document.getElementById('dp-amount').value = rem > 0 ? rem : '';
    document.getElementById('dp-date').value = todayISO();
    document.getElementById('dp-note').value = '';
    document.getElementById('dp-log-tx').checked = true;
    document.getElementById('dp-log-tx-label').textContent = d.kind === 'iOwe'
        ? 'Also log as an expense (Debt Repayment)'
        : 'Also log as income (repayment received)';
    fillAccountSelect(document.getElementById('dp-account'));
    syncAccountFieldVisibility();
    debtPaymentModal.classList.add('active');
}
window.openDebtPaymentModal = openDebtPaymentModal;

function closeDebtPaymentModal() {
    debtPaymentModal.classList.remove('active');
    payingDebtId = null;
}

document.getElementById('debt-payment-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const form = e.target;
    const d = state.debts.find(x => x.id === payingDebtId);
    if (!d) return;
    const amount = parseFloat(document.getElementById('dp-amount').value);
    const date = document.getElementById('dp-date').value;
    const note = document.getElementById('dp-note').value.trim();
    const logTx = document.getElementById('dp-log-tx').checked;
    const accountId = document.getElementById('dp-account').value || null;

    if (isNaN(amount) || amount <= 0 || !date) {
        showToast('Enter a valid amount and date', 'danger');
        return;
    }

    if (!form.classList.contains('reviewing')) {
        enterMoneyReview(form, [
            { label: 'Debt', value: d.name },
            ...(d.counterparty ? [{ label: 'With', value: d.counterparty }] : []),
            { label: 'Amount', value: formatNaira(amount), emphasis: true },
            { label: 'Date', value: shortDate(date) },
        ]);
        return;
    }
    exitMoneyReview(form);

    let txId = null;
    if (logTx) {
        txId = makeId('tx');
        state.transactions.push({
            id: txId,
            title: d.kind === 'iOwe' ? `Debt repayment — ${d.name}` : `Repayment received — ${d.name}`,
            type: d.kind === 'iOwe' ? 'expense' : 'income',
            amount,
            categoryId: d.kind === 'iOwe' ? 'cat-debt' : 'cat-gift',
            date,
            notes: note || (d.counterparty ? `${d.kind === 'iOwe' ? 'To' : 'From'} ${d.counterparty}` : ''),
            accountId
        });
    }

    d.payments.push({ id: makeId('pmt'), amount, date, note, txId });
    touchStreak();

    const settledNow = debtRemaining(d) <= 0 && d.status !== 'settled';
    if (settledNow) d.status = 'settled';

    saveData();
    closeDebtPaymentModal();
    renderDebtsView();
    updateDashboard();
    if (document.getElementById('view-transactions').classList.contains('active')) renderTransactionsList();
    showToast(settledNow ? `${d.name} is fully settled!` : `Payment of ${formatNaira(amount)} recorded`, 'success');
});


// --- Money I'm holding: other people's money kept in your own accounts ---
// Each person has a list of entries. Like transfers, these live outside
// state.transactions, so they never count as your income, spending or budgets.
//   entry = { id, kind: 'in' | 'out', amount, date, note, accountId, preCounted }
// An entry with an account moves that account's balance, so it still matches the
// bank. `preCounted` marks money the balance already included (e.g. it was part of
// the opening balance): it counts as the person's, without moving the balance.
function heldSigned(e) {
    return e.kind === 'in' ? e.amount : -e.amount;
}

function heldRound(n) {
    return Math.round(n * 100) / 100 || 0;
}

function heldPersonById(id) {
    return state.held.find(p => p.id === id) || null;
}

// What is left of a person's money. Below zero means you spent more than they sent.
function heldBalance(person) {
    return heldRound(person.entries.reduce((s, e) => s + heldSigned(e), 0));
}

// How much of an account's balance is other people's money.
function heldInAccount(accId) {
    return heldRound(state.held.reduce((sum, p) =>
        sum + p.entries.reduce((s, e) => s + (e.accountId === accId ? heldSigned(e) : 0), 0), 0));
}

function heldLiveAccountIds() {
    return new Set(state.accounts.filter(a => !a.archived).map(a => a.id));
}

// Other people's share of all the cash in your accounts (taken off your net worth).
function heldInCash() {
    const live = heldLiveAccountIds();
    return heldRound([...live].reduce((s, id) => s + heldInAccount(id), 0));
}

// How far you have dipped into other people's money: what you should be holding,
// minus the cash you have. One person owing you doesn't cover another's money.
function heldShortfall() {
    const live = heldLiveAccountIds();
    const due = state.held.reduce((sum, p) => sum + Math.max(0,
        p.entries.reduce((s, e) => s + (live.has(e.accountId) ? heldSigned(e) : 0), 0)), 0);
    if (due <= 0) return 0;
    const cash = state.accounts.filter(a => !a.archived).reduce((s, a) => s + accountBalance(a), 0);
    return Math.max(0, heldRound(due - cash));
}

function heldBalanceText(balance) {
    if (balance < 0) return `Owes you ${formatNaira(-balance)}`;
    return `${formatNaira(balance)} left`;
}

function heldEntryLabel(person, e) {
    return e.note || (e.kind === 'in' ? `Received from ${person.name}` : `Spent for ${person.name}`);
}

function renderHeldView() {
    const summary = document.getElementById('held-summary');
    const list = document.getElementById('held-list');
    if (!summary || !list) return;

    if (state.held.length === 0) {
        summary.innerHTML = '';
        list.innerHTML = placeholder('fa-vault', 'Nobody added yet. Add a person, then record what they send you and what you spend for them.');
        return;
    }

    const total = heldRound(state.held.reduce((s, p) => s + Math.max(0, heldBalance(p)), 0));
    const short = heldShortfall();
    summary.innerHTML = `
        <div class="nw-total">
            <span class="nw-total-label">You're holding for others</span>
            <span class="nw-total-value">${formatNaira(total)}</span>
        </div>
        ${short > 0 ? `<p class="held-warning" role="status"><i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i>
            <span>You've used <strong>${formatNaira(short)}</strong> of other people's money. Your accounts have less than you should be holding.</span></p>` : ''}`;

    // Keep a history the user opened open when the list is redrawn.
    const open = new Set([...list.querySelectorAll('details[open]')].map(d => d.closest('.held-card').dataset.personId));
    list.innerHTML = state.held.map(p => heldCardHtml(p, open.has(p.id))).join('');
    if (typeof labelIconButtons === 'function') labelIconButtons(list);
}

function heldCardHtml(p, historyOpen) {
    const balance = heldBalance(p);
    const sum = (kind) => p.entries.filter(e => e.kind === kind).reduce((s, e) => s + e.amount, 0);
    const rows = p.entries.slice().sort((a, b) => b.date.localeCompare(a.date)).map(e => {
        const acc = e.accountId ? accountById(e.accountId) : null;
        const label = heldEntryLabel(p, e);
        return `
            <button type="button" class="held-entry" data-entry-id="${escapeHtml(e.id)}"
                aria-label="${escapeHtml(label)}, ${e.kind === 'in' ? 'received' : 'spent'} ${formatNaira(e.amount)}, ${shortDate(e.date)}. Edit">
                <span class="held-entry-main">
                    <span class="held-entry-title">${escapeHtml(label)}</span>
                    <span class="held-entry-meta">${shortDate(e.date)}${acc ? ` · ${escapeHtml(acc.name)}` : ''}</span>
                </span>
                <span class="held-entry-amount ${e.kind === 'in' ? 'tx-in' : ''}">${e.kind === 'in' ? '+' : '−'}${formatNaira(e.amount)}</span>
            </button>`;
    }).join('');
    return `
        <div class="held-card debt-card glass-card" data-person-id="${escapeHtml(p.id)}">
            <div class="debt-card-head">
                <div><span class="debt-card-name">${escapeHtml(p.name)}</span></div>
                <span class="held-card-balance ${balance < 0 ? 'text-danger' : ''}">${heldBalanceText(balance)}</span>
            </div>
            <div class="debt-card-sub">Received ${formatNaira(sum('in'))} &bull; Spent ${formatNaira(sum('out'))}</div>
            <details class="debt-history"${historyOpen ? ' open' : ''}>
                <summary>History (${p.entries.length})</summary>
                ${rows || '<p class="subtle">Nothing recorded yet.</p>'}
            </details>
            <div class="debt-card-actions">
                <button type="button" class="btn btn-outline btn-sm" data-held-action="out"><i class="fa-solid fa-minus" aria-hidden="true"></i> Spent</button>
                <button type="button" class="btn btn-text btn-sm" data-held-action="in"><i class="fa-solid fa-plus" aria-hidden="true"></i> Received</button>
                <button type="button" class="btn-action btn-action-edit held-edit" data-held-action="rename" title="Rename"><i class="fa-solid fa-pen"></i></button>
                <button type="button" class="btn-action btn-action-delete" data-held-action="delete" title="Delete"><i class="fa-solid fa-trash-can"></i></button>
            </div>
        </div>`;
}

function refreshAfterHeldChange() {
    saveData();
    renderHeldView();
    updateDashboard();
    if (document.getElementById('view-transactions').classList.contains('active')) renderTransactionsList();
    if (document.getElementById('view-networth').classList.contains('active')) renderNetWorthView();
    if (document.getElementById('view-debts').classList.contains('active')) renderDebtsView();
}

document.getElementById('held-list').addEventListener('click', (e) => {
    const card = e.target.closest('.held-card');
    if (!card) return;
    const person = heldPersonById(card.dataset.personId);
    if (!person) return;
    const row = e.target.closest('.held-entry');
    if (row) {
        const entry = person.entries.find(x => x.id === row.dataset.entryId);
        if (entry) openHeldEntryModal(person, entry.kind, entry);
        return;
    }
    const btn = e.target.closest('[data-held-action]');
    if (!btn) return;
    const action = btn.dataset.heldAction;
    if (action === 'rename') openHeldPersonModal(person);
    else if (action === 'delete') deleteHeldPerson(person);
    else openHeldEntryModal(person, action);
});

async function deleteHeldPerson(person) {
    const moves = person.entries.some(e => e.accountId && !e.preCounted);
    if (!await confirmDialog({
        title: `Delete ${person.name}?`,
        message: person.entries.length
            ? `This deletes ${person.name}'s ${person.entries.length} record(s).${moves ? ' Your account balances will change, because this money will no longer be counted in them.' : ''}`
            : `This removes ${person.name} from the list.`,
        confirmLabel: 'Delete'
    })) return;
    state.held = state.held.filter(p => p.id !== person.id);
    refreshAfterHeldChange();
    showToast(`${person.name} removed`, 'success');
}

// Add or rename a person.
const heldPersonModal = document.getElementById('held-person-modal');
let editingHeldPersonId = null;

function openHeldPersonModal(person = null) {
    editingHeldPersonId = person ? person.id : null;
    document.getElementById('held-person-modal-title').textContent = person ? 'Rename Person' : 'Add Person';
    document.getElementById('held-person-name').value = person ? person.name : '';
    heldPersonModal.classList.add('active');
}

document.getElementById('btn-add-held-person').addEventListener('click', () => openHeldPersonModal());

function heldPersonByName(name) {
    const key = name.trim().toLowerCase();
    return state.held.find(p => p.name.trim().toLowerCase() === key) || null;
}

document.getElementById('held-person-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const name = document.getElementById('held-person-name').value.trim();
    if (!name) { showToast('Enter a name', 'danger'); return; }
    const same = heldPersonByName(name);
    if (same && same.id !== editingHeldPersonId) {
        showToast(`${same.name} is already on the list`, 'danger');
        return;
    }
    const person = heldPersonById(editingHeldPersonId);
    if (person) person.name = name;
    else state.held.push({ id: makeId('held'), name, entries: [] });
    heldPersonModal.classList.remove('active');
    refreshAfterHeldChange();
    showToast(person ? 'Name updated' : `${name} added`, 'success');
});

// Record money received from, or spent for, a person.
const heldEntryModal = document.getElementById('held-entry-modal');
let heldEntryContext = null; // { personId, kind, entryId }

function syncHeldCountedRow() {
    const row = document.getElementById('held-counted-row');
    row.hidden = !(heldEntryContext && heldEntryContext.kind === 'in' && document.getElementById('held-account').value);
}

function openHeldEntryModal(person, kind, entry = null) {
    heldEntryContext = { personId: person.id, kind, entryId: entry ? entry.id : null };
    const form = document.getElementById('held-entry-form');
    exitMoneyReview(form);
    document.getElementById('held-entry-title').textContent =
        kind === 'in' ? `Received from ${person.name}` : `Spent for ${person.name}`;
    document.getElementById('held-amount').value = entry ? entry.amount : '';
    document.getElementById('held-date').value = entry ? entry.date : todayISO();
    const note = document.getElementById('held-note');
    note.value = entry ? (entry.note || '') : '';
    note.placeholder = kind === 'in' ? 'e.g. Bank transfer' : 'e.g. Drugs, fuel, cash given back';
    // Spending comes out of the account holding most of this person's money.
    let accountId;
    if (entry) {
        accountId = entry.accountId || '';
    } else if (kind === 'out') {
        const live = heldLiveAccountIds();
        const byAcc = {};
        person.entries.forEach(e => { if (live.has(e.accountId)) byAcc[e.accountId] = (byAcc[e.accountId] || 0) + heldSigned(e); });
        const best = Object.entries(byAcc).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1])[0];
        if (best) accountId = best[0];
    }
    fillAccountSelect(document.getElementById('held-account'), accountId);
    syncAccountFieldVisibility();
    document.getElementById('held-counted').checked = Boolean(entry && entry.preCounted);
    syncHeldCountedRow();
    document.getElementById('btn-delete-held-entry').hidden = !entry;
    heldEntryModal.classList.add('active');
}

document.getElementById('held-account').addEventListener('change', syncHeldCountedRow);

document.getElementById('held-entry-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const form = e.target;
    const { personId, kind, entryId } = heldEntryContext || {};
    const person = heldPersonById(personId);
    if (!person) return;
    const amount = heldRound(parseFloat(document.getElementById('held-amount').value));
    const date = document.getElementById('held-date').value;
    const note = document.getElementById('held-note').value.trim();
    const accountId = document.getElementById('held-account').value || null;
    if (!(amount > 0) || !date) {
        showToast('Enter a valid amount and date', 'danger');
        return;
    }
    const existing = entryId ? person.entries.find(x => x.id === entryId) : null;
    // The tick box is only shown for money received; an old "spent" record keeps its flag.
    const preCounted = Boolean(accountId) &&
        (kind === 'in' ? document.getElementById('held-counted').checked : Boolean(existing && existing.preCounted));
    const after = heldRound(heldBalance(person) - (existing ? heldSigned(existing) : 0) + (kind === 'in' ? amount : -amount));

    if (!form.classList.contains('reviewing')) {
        const acc = accountId ? accountById(accountId) : null;
        enterMoneyReview(form, [
            { label: kind === 'in' ? 'From' : 'For', value: person.name },
            { label: 'Amount', value: formatNaira(amount), emphasis: true },
            { label: 'Date', value: shortDate(date) },
            ...(acc ? [{ label: 'Account', value: acc.name }] : []),
            { label: `${person.name}'s money after this`, value: heldBalanceText(after) },
        ]);
        return;
    }
    exitMoneyReview(form);

    if (existing) Object.assign(existing, { amount, date, note, accountId, preCounted });
    else {
        person.entries.push({ id: makeId('he'), kind, amount, date, note, accountId, preCounted });
        touchStreak();
    }
    heldEntryModal.classList.remove('active');
    refreshAfterHeldChange();
    showToast(`${person.name}: ${heldBalanceText(after)}`, 'success');
});

document.getElementById('btn-delete-held-entry').addEventListener('click', async () => {
    const { personId, entryId } = heldEntryContext || {};
    const person = heldPersonById(personId);
    if (!person || !entryId) return;
    if (!await confirmDialog({ message: 'Delete this record?' })) return;
    person.entries = person.entries.filter(x => x.id !== entryId);
    heldEntryModal.classList.remove('active');
    refreshAfterHeldChange();
    showToast('Record deleted', 'success');
});

// --- Move a debt to "Money I'm holding" ---
// For money that was recorded as "I owe" because it came into your account. Repayments
// that were logged as your spending become money spent for that person instead.
const heldMoveModal = document.getElementById('held-move-modal');
let movingDebtId = null;

function heldMoveIncomes(debt) {
    const linked = new Set(state.debts.flatMap(d => d.payments.map(p => p.txId)).filter(Boolean));
    const dayGap = (t) => Math.abs(new Date(t.date) - new Date(debt.createdDate)) / 86400000;
    return state.transactions
        .filter(t => t.type === 'income' && !linked.has(t.id) && t.amount <= debt.originalAmount + 0.005)
        .sort((a, b) => (Math.abs(a.amount - debt.originalAmount) > 0.005) - (Math.abs(b.amount - debt.originalAmount) > 0.005)
            || dayGap(a) - dayGap(b))
        .slice(0, 40);
}

// Work out the new records without changing anything.
// how: 'debt' (only the debt was recorded), 'income' (it was also logged as income),
//      'counted' (the account balance already includes it).
function planHeldMove(debt, { how, accountId = null, incomeIds = [] }) {
    const entries = [];
    const removeTxIds = [];
    const add = (kind, amount, date, note, acc, preCounted) => {
        if (amount > 0.005) entries.push({ id: makeId('he'), kind, amount: heldRound(amount), date, note, accountId: acc || null, preCounted: Boolean(acc && preCounted) });
    };
    let homeAccount = accountId;
    let incomeTotal = 0;
    let spendingTotal = 0;

    if (how === 'income') {
        const txs = incomeIds.map(id => state.transactions.find(t => t.id === id)).filter(Boolean);
        homeAccount = (txs.find(t => t.accountId) || {}).accountId || null;
        txs.forEach(t => {
            add('in', t.amount, t.date, t.title, t.accountId || homeAccount, !t.accountId);
            incomeTotal += t.amount;
            removeTxIds.push(t.id);
        });
        add('in', debt.originalAmount - incomeTotal, debt.createdDate, debt.name, homeAccount, true);
    } else {
        add('in', debt.originalAmount, debt.createdDate, debt.name, homeAccount, how === 'counted');
    }

    debt.payments.forEach(p => {
        const tx = p.txId ? state.transactions.find(t => t.id === p.txId) : null;
        if (tx) {
            // Same amount and account as the expense it replaces, so the balance doesn't move.
            add('out', tx.amount, tx.date, p.note || tx.title, tx.accountId || homeAccount, !tx.accountId);
            spendingTotal += tx.amount;
            removeTxIds.push(tx.id);
        } else {
            add('out', p.amount, p.date, p.note || `For ${debt.counterparty || debt.name}`, homeAccount, how !== 'debt');
        }
    });
    return { entries, removeTxIds, incomeTotal: heldRound(incomeTotal), spendingTotal: heldRound(spendingTotal) };
}

function heldMoveChoice() {
    const how = document.querySelector('input[name="held-move-how"]:checked').value;
    return {
        how,
        accountId: how === 'income' ? null : (document.getElementById('held-move-account').value || null),
        incomeIds: how === 'income'
            ? [...document.querySelectorAll('#held-move-incomes input:checked')].map(i => i.value) : []
    };
}

function syncHeldMoveFields() {
    const { how } = heldMoveChoice();
    const hasAccounts = state.accounts.some(a => !a.archived);
    document.getElementById('held-move-income-group').hidden = how !== 'income';
    document.getElementById('held-move-account-group').hidden = how === 'income' || !hasAccounts;
}

function openHeldMoveModal(debtId) {
    const d = state.debts.find(x => x.id === debtId);
    if (!d) return;
    movingDebtId = debtId;
    exitMoneyReview(document.getElementById('held-move-form'));
    document.getElementById('held-move-name').value = d.counterparty || d.name;

    const incomes = heldMoveIncomes(d);
    const match = incomes.find(t => Math.abs(t.amount - d.originalAmount) <= 0.005 &&
        Math.abs(new Date(t.date) - new Date(d.createdDate)) <= 7 * 86400000);
    document.getElementById('held-move-incomes').innerHTML = incomes.map(t => `
        <label class="held-income-row">
            <input type="checkbox" value="${escapeHtml(t.id)}"${match && match.id === t.id ? ' checked' : ''}>
            <span class="held-entry-main">
                <span class="held-entry-title">${escapeHtml(t.title)}</span>
                <span class="held-entry-meta">${shortDate(t.date)}</span>
            </span>
            <span class="held-entry-amount">${formatNaira(t.amount)}</span>
        </label>`).join('');

    const hasAccounts = state.accounts.some(a => !a.archived);
    document.getElementById('held-how-income-row').hidden = incomes.length === 0;
    document.getElementById('held-how-counted-row').hidden = !hasAccounts;
    document.getElementById(match ? 'held-how-income' : 'held-how-debt').checked = true;
    fillAccountSelect(document.getElementById('held-move-account'), state.settings.primaryAccountId || '');
    syncHeldMoveFields();
    heldMoveModal.classList.add('active');
}
window.openHeldMoveModal = openHeldMoveModal;

document.querySelectorAll('input[name="held-move-how"]').forEach(r => r.addEventListener('change', syncHeldMoveFields));

document.getElementById('held-move-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const form = e.target;
    const d = state.debts.find(x => x.id === movingDebtId);
    if (!d) return;
    const name = document.getElementById('held-move-name').value.trim();
    if (!name) { showToast('Enter whose money it is', 'danger'); return; }
    const choice = heldMoveChoice();
    if (choice.how === 'income' && choice.incomeIds.length === 0) {
        showToast('Tick the income entry that was their money', 'danger');
        return;
    }
    if (choice.how === 'counted' && !choice.accountId) {
        showToast('Choose the account that has the money', 'danger');
        return;
    }
    const plan = planHeldMove(d, choice);
    if (plan.incomeTotal > d.originalAmount + 0.005) {
        showToast(`Those entries add up to ${formatNaira(plan.incomeTotal)}, more than the ${formatNaira(d.originalAmount)} on this debt`, 'danger');
        return;
    }

    if (!form.classList.contains('reviewing')) {
        const sum = (kind) => plan.entries.filter(x => x.kind === kind).reduce((s, x) => s + x.amount, 0);
        // How each account's balance will move: new records in, replaced transactions out.
        const change = {};
        const bump = (id, n) => { if (id) change[id] = (change[id] || 0) + n; };
        plan.entries.forEach(x => { if (!x.preCounted) bump(x.accountId, heldSigned(x)); });
        plan.removeTxIds.forEach(id => {
            const t = state.transactions.find(x => x.id === id);
            bump(t.accountId, t.type === 'income' ? -t.amount : t.amount);
        });
        const moved = Object.entries(change).filter(([id, n]) => Math.abs(n) > 0.005 && accountById(id));
        enterMoneyReview(form, [
            { label: 'Whose money', value: name },
            { label: 'Received', value: formatNaira(sum('in')) },
            { label: 'Spent for them', value: formatNaira(sum('out')) },
            { label: 'Left', value: heldBalanceText(heldRound(sum('in') - sum('out'))), emphasis: true },
            ...(plan.incomeTotal > 0 ? [{ label: 'Taken out of your income', value: formatNaira(plan.incomeTotal) }] : []),
            ...(plan.spendingTotal > 0 ? [{ label: 'Taken out of your spending', value: formatNaira(plan.spendingTotal) }] : []),
            ...moved.map(([id, n]) => {
                const acc = accountById(id);
                return { label: `${acc.name} balance`, value: `${formatNaira(accountBalance(acc))} → ${formatNaira(accountBalance(acc) + n)}` };
            }),
        ]);
        return;
    }
    exitMoneyReview(form);

    let person = heldPersonByName(name);
    if (!person) {
        person = { id: makeId('held'), name, entries: [] };
        state.held.push(person);
    }
    person.entries.push(...plan.entries);
    const gone = new Set(plan.removeTxIds);
    state.transactions = state.transactions.filter(t => !gone.has(t.id));
    state.debts = state.debts.filter(x => x.id !== d.id);
    heldMoveModal.classList.remove('active');
    movingDebtId = null;
    refreshAfterHeldChange();
    switchToTab('held');
    showToast(`Moved. ${person.name}: ${heldBalanceText(heldBalance(person))}`, 'success');
});

// ============================================================================
//  Milestone 2 — habit strip, savings goals, investments, subscriptions
// ============================================================================

// --- Habit "Today" strip ---
function daysLeftInMonth() {
    const { year, month } = getActiveMonth();
    const now = new Date();
    const lastDay = new Date(year, month + 1, 0).getDate();
    const viewingCurrent = year === now.getFullYear() && month === now.getMonth();
    return viewingCurrent ? Math.max(1, lastDay - now.getDate() + 1) : lastDay;
}

function computeSafeToSpend() {
    const { year, month } = getActiveMonth();
    const { income, expense } = monthTotals();
    let unspentBudgets = 0;
    Object.keys(state.budgets).forEach(catId => {
        unspentBudgets += Math.max(0, state.budgets[catId] - monthCategorySpend(catId, year, month));
    });
    const safeMonth = income - expense - unspentBudgets;
    const left = daysLeftInMonth();
    return { safeMonth, perDay: safeMonth / left, daysLeft: left };
}

function computeStreak() {
    const days = [...new Set(state.settings.activityDays)].sort();
    if (days.length === 0) return { current: 0, best: 0 };
    let best = 1, run = 1;
    for (let i = 1; i < days.length; i++) {
        const diff = (new Date(days[i]) - new Date(days[i - 1])) / 86400000;
        run = diff === 1 ? run + 1 : 1;
        best = Math.max(best, run);
    }
    const today = todayISO();
    const yesterday = new Date(Date.now() - 86400000).toISOString().split('T')[0];
    let current = 0;
    if (days[days.length - 1] === today || days[days.length - 1] === yesterday) {
        current = 1;
        for (let i = days.length - 1; i > 0; i--) {
            if ((new Date(days[i]) - new Date(days[i - 1])) / 86400000 === 1) current++;
            else break;
        }
    }
    return { current, best };
}

function biggestMover() {
    const { year, month } = getActiveMonth();
    const prev = new Date(year, month - 1, 1);
    const pY = prev.getFullYear(), pM = prev.getMonth();
    const thisM = {}, lastM = {};
    state.transactions.forEach(tx => {
        if (tx.type !== 'expense') return;
        const d = new Date(tx.date);
        if (d.getFullYear() === year && d.getMonth() === month) thisM[tx.categoryId] = (thisM[tx.categoryId] || 0) + tx.amount;
        else if (d.getFullYear() === pY && d.getMonth() === pM) lastM[tx.categoryId] = (lastM[tx.categoryId] || 0) + tx.amount;
    });
    if (Object.keys(lastM).length === 0) return null;
    let top = null;
    new Set([...Object.keys(thisM), ...Object.keys(lastM)]).forEach(catId => {
        const delta = (thisM[catId] || 0) - (lastM[catId] || 0);
        if (!top || Math.abs(delta) > Math.abs(top.delta)) top = { catId, delta, base: lastM[catId] || 0 };
    });
    return top && Math.abs(top.delta) >= 1000 ? top : null;
}

function renderTodayStrip() {
    const box = document.getElementById('dashboard-today-strip');
    if (!box) return;

    const s = computeSafeToSpend();
    let safeTone = 'good';
    if (s.safeMonth < 0) safeTone = 'bad';
    else if (s.perDay < 2000) safeTone = 'warn';

    // The hero: one number, big, with a plain-language line under it.
    box.className = `hero-main today-${safeTone}`;
    box.innerHTML = `
        <span class="hero-label" id="hero-label">${s.safeMonth < 0 ? 'Over your plan by' : 'Safe to spend'}</span>
        <span class="hero-value">${formatNaira(Math.abs(s.safeMonth))}</span>
        <span class="hero-sub">${s.safeMonth < 0
            ? 'this month. Ease off until next month.'
            : `About ${formatNaira(Math.max(0, s.perDay))} a day for the next ${s.daysLeft} day${s.daysLeft > 1 ? 's' : ''}`}</span>`;

    // Secondary tiles live inside "More insights".
    const extra = document.getElementById('dashboard-extra-strip');
    if (!extra) return;
    const streak = computeStreak();
    const mover = biggestMover();
    const tiles = [`
        <div class="today-tile">
            <span class="today-label">Logging streak</span>
            <span class="today-value">${streak.current === 0 ? '—' : `${streak.current} <i class="fa-solid fa-fire" style="color:var(--color-warning)" aria-hidden="true"></i>`}</span>
            <span class="today-sub">${streak.current === 0 ? 'Log something today to start' : `Best run: ${streak.best} days`}</span>
        </div>`];
    if (mover) {
        const cat = catById(mover.catId);
        const up = mover.delta > 0;
        const pct = mover.base > 0 ? Math.round(Math.abs(mover.delta) / mover.base * 100) : null;
        tiles.push(`
            <div class="today-tile today-${up ? 'warn' : 'good'}">
                <span class="today-label">vs last month</span>
                <span class="today-value">${escapeHtml(cat.name)}</span>
                <span class="today-sub">${up ? '+' : '−'}${formatNaira(Math.abs(mover.delta))}${pct !== null ? ` (${pct}% ${up ? 'more' : 'less'})` : ''}</span>
            </div>`);
    }
    extra.innerHTML = tiles.join('');
}

// --- Savings goals ---
function goalProgress(g) {
    return g.targetAmount > 0 ? Math.min(100, Math.round(g.savedAmount / g.targetAmount * 100)) : 0;
}

function goalMonthlyNeeded(g) {
    if (!g.targetDate) return null;
    const remaining = Math.max(0, g.targetAmount - g.savedAmount);
    const months = Math.max(1, Math.ceil((new Date(g.targetDate) - new Date()) / (30 * 86400000)));
    return remaining / months;
}

function renderGoalsWidget() {
    const box = document.getElementById('dashboard-goals-list');
    if (!box) return;
    if (state.goals.length === 0) {
        box.innerHTML = placeholder('fa-bullseye', 'No savings goals yet. Set one for a certificate or your emergency fund.');
        return;
    }
    const active = state.goals.filter(g => g.status === 'active').slice(0, 3);
    const totalSaved = state.goals.reduce((s, g) => s + g.savedAmount, 0);
    const totalTarget = state.goals.reduce((s, g) => s + g.targetAmount, 0);
    box.innerHTML =
        (active.length ? active : state.goals.slice(0, 3)).map(g => `
            <div class="goal-mini">
                <div class="goal-mini-row"><span>${escapeHtml(g.name)}</span><span class="goal-mini-amount">${formatNaira(g.savedAmount)} <span class="goal-mini-target">/ ${formatNaira(g.targetAmount)}</span></span></div>
                <div class="budget-progress-track"><div class="budget-progress-bar progress-safe" style="width:${goalProgress(g)}%"></div></div>
            </div>`).join('') +
        `<div class="goal-mini-total">Saved ${formatNaira(totalSaved)} of ${formatNaira(totalTarget)} across ${state.goals.length} goal${state.goals.length > 1 ? 's' : ''}</div>`;
}

function renderGoalsView() {
    const box = document.getElementById('goals-list');
    if (!box) return;
    box.innerHTML = '';
    if (state.goals.length === 0) {
        box.innerHTML = placeholder('fa-bullseye', 'No goals yet. Use “New Goal” to start a sinking fund.');
        return;
    }
    const isReached = g => g.status === 'reached' || g.savedAmount >= g.targetAmount;
    const active = state.goals.filter(g => !isReached(g));
    const reached = state.goals.filter(isReached);

    active.forEach(g => box.appendChild(goalCard(g)));

    if (reached.length > 0) {
        const details = document.createElement('details');
        details.className = 'debt-group debt-group-collapsible';
        details.innerHTML = `<summary class="debt-group-title"><i class="fa-solid fa-chevron-right debt-group-chevron"></i> Reached <span>${reached.length}</span></summary>`;
        reached.forEach(g => details.appendChild(goalCard(g)));
        box.appendChild(details);
    }
}

function goalCard(g) {
    const pct = goalProgress(g);
    const reached = g.status === 'reached' || g.savedAmount >= g.targetAmount;
    const monthly = goalMonthlyNeeded(g);
    const history = g.contributions.length
        ? g.contributions.slice().sort((a, b) => new Date(b.date) - new Date(a.date)).map(c =>
            `<li><span>${shortDate(c.date)}</span><span>${formatNaira(c.amount)}</span><span class="debt-hist-note">${escapeHtml(c.note || '')}</span></li>`).join('')
        : '<li class="subtle">No contributions yet.</li>';
    const note = reached ? 'Reached!' : (monthly ? `${formatNaira(monthly)}/month to hit target` : '');
    const card = document.createElement('div');
    card.className = 'goal-card glass-card' + (reached ? ' is-settled' : '');
    card.innerHTML = `
        <div class="goal-card-head">
            <div class="goal-card-icon" style="background:${g.color}20;color:${g.color}"><i class="${g.icon || 'fa-solid fa-bullseye'}"></i></div>
            <div class="goal-card-title">
                <span class="goal-card-name">${escapeHtml(g.name)}</span>
                <span class="goal-card-meta">${g.targetDate ? `Target ${shortDate(g.targetDate)}` : 'No deadline'}</span>
            </div>
            <span class="goal-card-pct">${pct}%</span>
        </div>
        <div class="budget-progress-track"><div class="budget-progress-bar ${reached ? 'progress-safe' : 'progress-warning'}" style="width:${pct}%"></div></div>
        <div class="goal-card-amounts">
            <span class="goal-card-saved">${formatNaira(g.savedAmount)}</span>
            <span class="goal-card-target">of ${formatNaira(g.targetAmount)}</span>
        </div>
        ${note ? `<div class="goal-card-sub">${note}</div>` : ''}
        <details class="debt-history"><summary>Contributions (${g.contributions.length})</summary><ul>${history}</ul></details>
        <div class="debt-card-actions">
            <button class="btn btn-outline btn-sm" onclick="openContributeModal('${g.id}')"><i class="fa-solid fa-plus"></i> Contribute</button>
            <button class="btn btn-text btn-sm" onclick="openGoalModal('${g.id}')"><i class="fa-solid fa-pen"></i> Edit</button>
            <button class="btn-action btn-action-delete" onclick="deleteGoal('${g.id}')" title="Delete"><i class="fa-solid fa-trash-can"></i></button>
        </div>
    `;
    return card;
}

const goalModal = document.getElementById('goal-modal');
let editingGoalId = null;

function openGoalModal(id = null) {
    const g = id ? state.goals.find(x => x.id === id) : null;
    editingGoalId = g ? g.id : null;
    document.getElementById('goal-modal-title').textContent = g ? 'Edit Goal' : 'New Goal';
    document.getElementById('goal-name').value = g ? g.name : '';
    document.getElementById('goal-target').value = g ? g.targetAmount : '';
    document.getElementById('goal-date').value = g && g.targetDate ? g.targetDate : '';
    buildIconPicker(document.getElementById('goal-icon'), GOAL_ICONS);
    setIconPicker('goal-icon', g ? (g.icon || 'fa-solid fa-bullseye') : 'fa-solid fa-bullseye');
    setColorPicker('goal-color', g ? g.color : '#8b5cf6');
    tintIconPicker('goal-icon', g ? g.color : '#8b5cf6');
    goalModal.classList.add('active');
}
window.openGoalModal = openGoalModal;
function closeGoalModal() { goalModal.classList.remove('active'); editingGoalId = null; }

document.getElementById('goal-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const name = document.getElementById('goal-name').value.trim();
    const targetAmount = parseFloat(document.getElementById('goal-target').value);
    const targetDate = document.getElementById('goal-date').value || null;
    const icon = getIconPicker('goal-icon');
    const color = document.getElementById('goal-color').value;
    if (!name || isNaN(targetAmount) || targetAmount <= 0) {
        showToast('Fill in a name and target amount', 'danger');
        return;
    }
    if (editingGoalId) {
        const g = state.goals.find(x => x.id === editingGoalId);
        if (g) {
            Object.assign(g, { name, targetAmount, targetDate, icon, color });
            g.status = g.savedAmount >= g.targetAmount ? 'reached' : 'active';
        }
    } else {
        state.goals.push({ id: makeId('goal'), name, targetAmount, targetDate, savedAmount: 0, icon, color, status: 'active', contributions: [] });
    }
    saveData();
    closeGoalModal();
    renderGoalsView();
    updateDashboard();
    showToast('Goal saved', 'success');
});

window.deleteGoal = async function(id) {
    if (!await confirmDialog({ message: 'Delete this goal? Contributions already logged as transactions stay.' })) return;
    state.goals = state.goals.filter(g => g.id !== id);
    saveData();
    renderGoalsView();
    updateDashboard();
    showToast('Goal removed', 'success');
};

function addGoalContribution(g, amount, date, note, logTx, accountId = null) {
    let txId = null;
    if (logTx) {
        txId = makeId('tx');
        state.transactions.push({
            id: txId, title: `Savings — ${g.name}`, type: 'expense', amount,
            categoryId: 'cat-savings', date, notes: note, accountId
        });
    }
    g.contributions.push({ id: makeId('gc'), amount, date, note, txId });
    g.savedAmount += amount;
    const reachedNow = g.savedAmount >= g.targetAmount && g.status !== 'reached';
    if (reachedNow) g.status = 'reached';
    showToast(reachedNow ? `${g.name} goal reached!` : `${formatNaira(amount)} added to ${g.name}`, 'success');
}

const contributeModal = document.getElementById('contribute-modal');
let contributingGoalId = null;

function openContributeModal(id) {
    const g = state.goals.find(x => x.id === id);
    if (!g) return;
    contributingGoalId = id;
    exitMoneyReview(document.getElementById('contribute-form'));
    document.getElementById('contribute-title').textContent = `Contribute — ${g.name}`;
    document.getElementById('contribute-amount').value = '';
    document.getElementById('contribute-date').value = todayISO();
    document.getElementById('contribute-note').value = '';
    document.getElementById('contribute-log-tx').checked = true;
    fillAccountSelect(document.getElementById('contribute-account'));
    syncAccountFieldVisibility();
    contributeModal.classList.add('active');
}
window.openContributeModal = openContributeModal;
function closeContributeModal() { contributeModal.classList.remove('active'); contributingGoalId = null; }

document.getElementById('contribute-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const form = e.target;
    const g = state.goals.find(x => x.id === contributingGoalId);
    if (!g) return;
    const amount = parseFloat(document.getElementById('contribute-amount').value);
    const date = document.getElementById('contribute-date').value;
    const note = document.getElementById('contribute-note').value.trim();
    const logTx = document.getElementById('contribute-log-tx').checked;
    const accountId = document.getElementById('contribute-account').value || null;
    if (isNaN(amount) || amount <= 0 || !date) { showToast('Enter a valid amount and date', 'danger'); return; }
    if (!form.classList.contains('reviewing')) {
        enterMoneyReview(form, [
            { label: 'Goal', value: g.name },
            { label: 'Amount', value: formatNaira(amount), emphasis: true },
            { label: 'Date', value: shortDate(date) },
        ]);
        return;
    }
    exitMoneyReview(form);
    addGoalContribution(g, amount, date, note, logTx, accountId);
    touchStreak();
    saveData();
    closeContributeModal();
    renderGoalsView();
    updateDashboard();
    if (document.getElementById('view-transactions').classList.contains('active')) renderTransactionsList();
});

// --- Pay yourself first ---
const fundGoalsModal = document.getElementById('fund-goals-modal');

// The guard in initFormValidityGuards only sees native validity, so "at least one
// amount" is expressed as a custom validity message on the first input.
function syncFundGoalsValidity() {
    const inputs = [...document.querySelectorAll('.fund-goal-input')];
    const anyAmount = inputs.some(inp => parseFloat(inp.value) > 0);
    inputs[0]?.setCustomValidity(anyAmount ? '' : 'Enter an amount for at least one goal, or choose “Not now”.');
}
document.getElementById('fund-goals-form').addEventListener('input', syncFundGoalsValidity);

function maybePromptFundGoals() {
    const active = state.goals.filter(g => g.status === 'active');
    if (active.length === 0 || !fundGoalsModal) return;
    exitMoneyReview(document.getElementById('fund-goals-form'));
    document.getElementById('fund-goals-list').innerHTML = active.map(g => `
        <label class="fund-goal-row">
            <span class="fund-goal-name">${escapeHtml(g.name)}</span>
            <span class="fund-goal-meta">${formatNaira(g.savedAmount)} / ${formatNaira(g.targetAmount)}</span>
            <span class="input-prefix-wrapper">
                <span class="input-prefix">₦</span>
                <input type="number" class="fund-goal-input" data-goal="${g.id}" min="0" step="0.01" placeholder="0">
            </span>
        </label>`).join('');
    syncFundGoalsValidity();
    fundGoalsModal.classList.add('active');
}
function closeFundGoalsModal() { fundGoalsModal.classList.remove('active'); }

document.getElementById('fund-goals-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const form = e.target;
    const entries = [...document.querySelectorAll('.fund-goal-input')]
        .map(inp => ({ g: state.goals.find(x => x.id === inp.dataset.goal), amount: parseFloat(inp.value) }))
        .filter(({ g, amount }) => g && amount > 0);
    if (entries.length === 0) { closeFundGoalsModal(); return; }

    const date = todayISO();
    if (!form.classList.contains('reviewing')) {
        const total = entries.reduce((sum, x) => sum + x.amount, 0);
        enterMoneyReview(form, entries.length === 1
            ? [
                { label: 'Goal', value: entries[0].g.name },
                { label: 'Amount', value: formatNaira(entries[0].amount), emphasis: true },
                { label: 'Date', value: shortDate(date) },
            ]
            : [
                ...entries.map(({ g, amount }) => ({ label: g.name, value: formatNaira(amount) })),
                { label: 'Total', value: formatNaira(total), emphasis: true },
                { label: 'Date', value: shortDate(date) },
            ]);
        return;
    }
    exitMoneyReview(form);
    entries.forEach(({ g, amount }) => addGoalContribution(g, amount, date, 'Pay yourself first', true));
    touchStreak();
    saveData();
    updateDashboard();
    closeFundGoalsModal();
});

// --- Investments ---
function invRate() { return state.settings.usdRate; }

function toNaira(amount, ccy) {
    if (ccy === 'USD') return invRate() ? amount * invRate() : null;
    return amount;
}

function holdingCcy(holdingId) {
    const h = state.investments.holdings.find(x => x.id === holdingId);
    return h ? h.currency : 'NGN';
}

function holdingValueNaira(h) { return toNaira(h.units * h.currentPrice, h.currency); }
function holdingCostNaira(h) { return toNaira(h.units * h.avgCost, h.currency); }

function portfolioTotals() {
    const byCcy = { NGN: { value: 0, cost: 0 }, USD: { value: 0, cost: 0 } };
    let valueN = 0, costN = 0, realized = 0, missingRate = false;
    state.investments.holdings.forEach(h => {
        const ccy = h.currency === 'USD' ? 'USD' : 'NGN';
        byCcy[ccy].value += h.units * h.currentPrice;
        byCcy[ccy].cost += h.units * h.avgCost;
        const v = holdingValueNaira(h), c = holdingCostNaira(h);
        if (v === null || c === null) { missingRate = true; return; }
        valueN += v; costN += c;
    });
    state.investments.activity.forEach(a => {
        if (a.type !== 'sell') return;
        const pl = toNaira(a.realizedPL || 0, holdingCcy(a.holdingId));
        if (pl !== null) realized += pl;
    });
    return {
        valueN, costN, unrealized: valueN - costN, realized, missingRate, byCcy,
        usdValueNaira: toNaira(byCcy.USD.value, 'USD') // null if rate missing
    };
}

function renderInvestmentsWidget() {
    const box = document.getElementById('dashboard-invest-list');
    if (!box) return;
    if (state.investments.holdings.length === 0) {
        box.innerHTML = placeholder('fa-arrow-trend-up', 'No holdings yet. Add your stocks to track value and returns.');
        return;
    }
    const t = portfolioTotals();
    const plPct = t.costN > 0 ? Math.round(t.unrealized / t.costN * 100) : 0;
    const up = t.unrealized >= 0;
    box.innerHTML = `
        <div class="invest-widget-value">${formatNaira(t.valueN)}<span class="invest-widget-caption"> portfolio value</span></div>
        <div class="invest-widget-pl ${up ? 'text-success' : 'text-danger'}">
            <i class="fa-solid fa-caret-${up ? 'up' : 'down'}" aria-hidden="true"></i> ${up ? '+' : '−'}${formatNaira(Math.abs(t.unrealized))} (${plPct}%) unrealised
        </div>
        ${t.missingRate ? `<div class="nw-cap-msg subtle">Set a ₦/$ rate on the Investments page to value USD holdings.</div>` : ''}
    `;
}

function renderInvestmentsView() {
    renderPortfolioSummary();
    renderHoldingsList();
}

function renderPortfolioSummary() {
    const box = document.getElementById('portfolio-summary');
    if (!box) return;
    const hasUsd = state.investments.holdings.some(h => h.currency === 'USD');
    const t = portfolioTotals();
    const up = t.unrealized >= 0;
    const plPct = t.costN > 0 ? Math.round(t.unrealized / t.costN * 100) : 0;
    box.innerHTML = `
        <div class="portfolio-metrics">
            <div><span class="pm-label">Value</span><span class="pm-value">${formatNaira(t.valueN)}</span></div>
            <div><span class="pm-label">Cost basis</span><span class="pm-value">${formatNaira(t.costN)}</span></div>
            <div><span class="pm-label">Unrealised</span><span class="pm-value ${up ? 'text-success' : 'text-danger'}">${up ? '+' : ''}${formatNaira(t.unrealized)} (${plPct}%)</span></div>
            <div><span class="pm-label">Realised</span><span class="pm-value ${t.realized >= 0 ? 'text-success' : 'text-danger'}">${t.realized >= 0 ? '+' : ''}${formatNaira(t.realized)}</span></div>
        </div>
        <div class="portfolio-metrics margin-top">
            <div><span class="pm-label">NGX Stocks</span><span class="pm-value">${formatNaira(t.byCcy.NGN.value)}</span></div>
            ${hasUsd ? `<div>
                <span class="pm-label">US Stocks</span>
                <span class="pm-value">$${t.byCcy.USD.value.toLocaleString()}</span>
                ${t.usdValueNaira !== null ? `<span class="holding-value-naira">≈ ${formatNaira(t.usdValueNaira)}</span>` : '<span class="pill pill-due">rate needed</span>'}
            </div>` : ''}
        </div>
        ${hasUsd ? `
        <div class="portfolio-fx">
            <label for="usd-rate-input">₦ per US$1</label>
            <span class="input-prefix-wrapper">
                <span class="input-prefix">₦</span>
                <input type="number" id="usd-rate-input" min="0" step="0.01" value="${invRate() || ''}" placeholder="e.g. 1600">
            </span>
            ${t.missingRate ? '<span class="pill pill-due">rate needed</span>' : ''}
        </div>` : ''}
    `;
    const rateInput = document.getElementById('usd-rate-input');
    if (rateInput) rateInput.addEventListener('change', () => {
        const v = parseFloat(rateInput.value);
        state.settings.usdRate = (isNaN(v) || v <= 0) ? null : v;
        saveData();
        renderInvestmentsView();
        updateDashboard();
    });
}

function renderHoldingsList() {
    const box = document.getElementById('holdings-list');
    if (!box) return;
    box.innerHTML = '';
    if (state.investments.holdings.length === 0) {
        box.innerHTML = placeholder('fa-arrow-trend-up', 'No holdings yet. Use “Add Holding”.');
        return;
    }
    const t = portfolioTotals();
    const groups = [
        { label: 'NGX Stocks', ccy: 'NGN', total: formatNaira(t.byCcy.NGN.value),
          items: state.investments.holdings.filter(h => h.currency !== 'USD') },
        { label: 'US Stocks', ccy: 'USD', total: `$${t.byCcy.USD.value.toLocaleString()}`,
          items: state.investments.holdings.filter(h => h.currency === 'USD') }
    ];
    groups.forEach(g => {
        if (g.items.length === 0) return;
        const section = document.createElement('div');
        section.className = 'debt-group';
        section.innerHTML = `<h3 class="debt-group-title">${g.label} <span>${g.items.length}</span> <span class="debt-group-total">${g.total}</span></h3>`;
        g.items.forEach(h => section.appendChild(holdingCard(h)));
        box.appendChild(section);
    });
}

function holdingCard(h) {
    const sym = h.currency === 'USD' ? '$' : '₦';
    const valueLocal = h.units * h.currentPrice;
    const costLocal = h.units * h.avgCost;
    const plLocal = valueLocal - costLocal;
    const plPct = costLocal > 0 ? Math.round(plLocal / costLocal * 100) : 0;
    const up = plLocal >= 0;
    const nairaValue = holdingValueNaira(h);
    const acts = state.investments.activity.filter(a => a.holdingId === h.id)
        .slice().sort((a, b) => new Date(b.date) - new Date(a.date));
    const history = acts.length
        ? acts.map(a => `<li>
            <span>${shortDate(a.date)}</span>
            <span>${a.type}${a.type !== 'dividend' ? ` ${a.units} @ ${sym}${a.pricePerUnit}` : ''}</span>
            <span class="debt-hist-note">${sym}${Math.round(a.amount).toLocaleString()}${a.type === 'sell' && a.realizedPL ? ` &bull; P/L ${sym}${Math.round(a.realizedPL).toLocaleString()}` : ''}</span>
          </li>`).join('')
        : '<li class="subtle">No activity recorded.</li>';

    const card = document.createElement('div');
    card.className = 'holding-card glass-card';
    card.innerHTML = `
        <div class="holding-head">
            <div class="holding-title">
                <span class="holding-name">${escapeHtml(h.name)} ${h.ticker ? `<span class="holding-ticker">${escapeHtml(h.ticker)}</span>` : ''}</span>
                <span class="holding-meta">${h.units} units &bull; avg ${sym}${h.avgCost} &bull; ${escapeHtml(h.account || 'account n/a')} &bull; ${h.currency}</span>
            </div>
            <div class="holding-value">
                <span>${sym}${Math.round(valueLocal).toLocaleString()}</span>
                ${nairaValue !== null && h.currency === 'USD' ? `<span class="holding-value-naira">≈ ${formatNaira(nairaValue)}</span>` : ''}
            </div>
        </div>
        <div class="holding-price-row">
            <label>Price ${sym}</label>
            <input type="number" class="holding-price-input" min="0" step="0.01" value="${h.currentPrice}" onchange="setHoldingPrice('${h.id}', this.value)">
            <span class="holding-pl ${up ? 'text-success' : 'text-danger'}">${up ? '+' : ''}${sym}${Math.round(plLocal).toLocaleString()} (${plPct}%)</span>
        </div>
        <details class="debt-history"><summary>Activity (${acts.length})</summary><ul>${history}</ul></details>
        <div class="debt-card-actions">
            <button class="btn btn-outline btn-sm" onclick="openActivityModal('${h.id}','buy')">Buy</button>
            <button class="btn btn-text btn-sm" onclick="openActivityModal('${h.id}','sell')">Sell</button>
            <button class="btn btn-text btn-sm" onclick="openActivityModal('${h.id}','dividend')">Dividend</button>
            <button class="btn btn-text btn-sm" onclick="openHoldingModal('${h.id}')"><i class="fa-solid fa-pen"></i> Edit</button>
            <button class="btn-action btn-action-delete" onclick="deleteHolding('${h.id}')" title="Delete"><i class="fa-solid fa-trash-can"></i></button>
        </div>
    `;
    return card;
}

window.setHoldingPrice = function(id, val) {
    const h = state.investments.holdings.find(x => x.id === id);
    if (!h) return;
    const v = parseFloat(val);
    if (isNaN(v) || v < 0) return;
    h.currentPrice = v;
    saveData();
    renderInvestmentsView();
    updateDashboard();
};

const holdingModal = document.getElementById('holding-modal');
let editingHoldingId = null;

function openHoldingModal(id = null) {
    const h = id ? state.investments.holdings.find(x => x.id === id) : null;
    editingHoldingId = h ? h.id : null;
    document.getElementById('holding-modal-title').textContent = h ? 'Edit Holding' : 'Add Holding';
    document.querySelector(`input[name="holding-ccy"][value="${h ? h.currency : 'NGN'}"]`).checked = true;
    document.getElementById('holding-name').value = h ? h.name : '';
    document.getElementById('holding-ticker').value = h ? (h.ticker || '') : '';
    document.getElementById('holding-account').value = h ? (h.account || '') : '';
    document.getElementById('holding-units').value = h ? h.units : '';
    document.getElementById('holding-avgcost').value = h ? h.avgCost : '';
    document.getElementById('holding-price').value = h ? h.currentPrice : '';
    document.getElementById('holding-notes').value = h ? (h.notes || '') : '';
    holdingModal.classList.add('active');
}
window.openHoldingModal = openHoldingModal;
function closeHoldingModal() { holdingModal.classList.remove('active'); editingHoldingId = null; }

document.getElementById('holding-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const currency = document.querySelector('input[name="holding-ccy"]:checked').value;
    const name = document.getElementById('holding-name').value.trim();
    const ticker = document.getElementById('holding-ticker').value.trim().toUpperCase();
    const account = document.getElementById('holding-account').value.trim();
    const units = parseFloat(document.getElementById('holding-units').value);
    const avgCost = parseFloat(document.getElementById('holding-avgcost').value);
    const currentPriceRaw = parseFloat(document.getElementById('holding-price').value);
    const notes = document.getElementById('holding-notes').value.trim();
    if (!name || isNaN(units) || units < 0 || isNaN(avgCost) || avgCost < 0) {
        showToast('Fill in name, units and average cost', 'danger');
        return;
    }
    const currentPrice = isNaN(currentPriceRaw) ? avgCost : currentPriceRaw;
    if (editingHoldingId) {
        const h = state.investments.holdings.find(x => x.id === editingHoldingId);
        if (h) Object.assign(h, { currency, name, ticker, account, units, avgCost, currentPrice, notes });
    } else {
        state.investments.holdings.push({ id: makeId('hold'), currency, name, ticker, account, units, avgCost, currentPrice, notes });
    }
    saveData();
    closeHoldingModal();
    renderInvestmentsView();
    updateDashboard();
    showToast('Holding saved', 'success');
});

window.deleteHolding = async function(id) {
    if (!await confirmDialog({ message: 'Delete this holding and its recorded activity? Cash transactions already logged stay.' })) return;
    state.investments.holdings = state.investments.holdings.filter(h => h.id !== id);
    state.investments.activity = state.investments.activity.filter(a => a.holdingId !== id);
    saveData();
    renderInvestmentsView();
    updateDashboard();
    showToast('Holding removed', 'success');
};

const activityModal = document.getElementById('activity-modal');
let activityHoldingId = null;

function syncActivityFields() {
    const t = document.querySelector('input[name="activity-type"]:checked').value;
    const hide = t === 'dividend';
    document.getElementById('activity-units-group').hidden = hide;
    document.getElementById('activity-price-group').hidden = hide;
    document.getElementById('activity-log-tx-label').textContent = t === 'dividend'
        ? 'Log dividend as income'
        : (t === 'buy' ? 'Also log the purchase as a cash expense' : 'Also log the proceeds as cash income');
}

function recalcActivityAmount() {
    const t = document.querySelector('input[name="activity-type"]:checked').value;
    if (t === 'dividend') return;
    const units = parseFloat(document.getElementById('activity-units').value) || 0;
    const price = parseFloat(document.getElementById('activity-price').value) || 0;
    const fee = parseFloat(document.getElementById('activity-fee').value) || 0;
    const gross = units * price;
    document.getElementById('activity-amount').value = (t === 'buy' ? gross + fee : Math.max(0, gross - fee)).toFixed(2);
}

function openActivityModal(holdingId, type) {
    const h = state.investments.holdings.find(x => x.id === holdingId);
    if (!h) return;
    activityHoldingId = holdingId;
    exitMoneyReview(document.getElementById('activity-form'));
    document.getElementById('activity-modal-title').textContent =
        `${type[0].toUpperCase() + type.slice(1)} — ${h.name}`;
    document.querySelector(`input[name="activity-type"][value="${type}"]`).checked = true;
    document.getElementById('activity-units').value = type === 'sell' ? h.units : (type === 'dividend' ? '' : '');
    document.getElementById('activity-price').value = type === 'dividend' ? '' : h.currentPrice;
    document.getElementById('activity-fee').value = '';
    document.getElementById('activity-amount').value = '';
    document.getElementById('activity-date').value = todayISO();
    document.getElementById('activity-note').value = '';
    document.getElementById('activity-log-tx').checked = (type === 'dividend');
    fillAccountSelect(document.getElementById('activity-account'));
    syncAccountFieldVisibility();
    syncActivityFields();
    recalcActivityAmount();
    activityModal.classList.add('active');
}
window.openActivityModal = openActivityModal;
function closeActivityModal() { activityModal.classList.remove('active'); activityHoldingId = null; }

['activity-units', 'activity-price', 'activity-fee'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.addEventListener('input', recalcActivityAmount);
});
document.querySelectorAll('input[name="activity-type"]').forEach(r => r.addEventListener('change', () => {
    syncActivityFields();
    recalcActivityAmount();
}));

document.getElementById('activity-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const form = e.target;
    const h = state.investments.holdings.find(x => x.id === activityHoldingId);
    if (!h) return;
    const type = document.querySelector('input[name="activity-type"]:checked').value;
    const units = parseFloat(document.getElementById('activity-units').value) || 0;
    const price = parseFloat(document.getElementById('activity-price').value) || 0;
    const fee = parseFloat(document.getElementById('activity-fee').value) || 0;
    const amount = parseFloat(document.getElementById('activity-amount').value);
    const date = document.getElementById('activity-date').value;
    const note = document.getElementById('activity-note').value.trim();
    const logTx = document.getElementById('activity-log-tx').checked;
    const accountId = document.getElementById('activity-account').value || null;

    if (!date || isNaN(amount) || amount <= 0) { showToast('Enter a valid amount and date', 'danger'); return; }
    if (type !== 'dividend' && units <= 0) { showToast('Enter the number of units', 'danger'); return; }
    if (type === 'sell' && units > h.units) { showToast(`You only hold ${h.units} units`, 'danger'); return; }

    if (!form.classList.contains('reviewing')) {
        enterMoneyReview(form, [
            { label: 'Holding', value: h.name },
            { label: 'Action', value: type[0].toUpperCase() + type.slice(1) },
            ...(type !== 'dividend' ? [
                { label: 'Units', value: String(units) },
                { label: 'Price / Unit', value: formatMoney(price, h.currency) },
            ] : []),
            ...(fee > 0 ? [{ label: 'Fee', value: formatMoney(fee, h.currency) }] : []),
            { label: 'Total Amount', value: formatMoney(amount, h.currency), emphasis: true },
            { label: 'Date', value: shortDate(date) },
        ]);
        return;
    }
    exitMoneyReview(form);

    let realizedPL = 0;
    if (type === 'buy') {
        const newUnits = h.units + units;
        h.avgCost = newUnits > 0 ? (h.units * h.avgCost + units * price) / newUnits : price;
        h.units = newUnits;
    } else if (type === 'sell') {
        realizedPL = (price - h.avgCost) * units - fee;
        h.units = Math.max(0, h.units - units);
    }

    let txId = null;
    if (logTx) {
        const convertedAmount = toNaira(amount, h.currency);
        if (convertedAmount === null) {
            showToast('Set a ₦/$ rate on the Investments page before logging this as a cash transaction — the trade was still recorded.', 'danger');
        } else {
            txId = makeId('tx');
            const isIncome = (type === 'sell' || type === 'dividend');
            state.transactions.push({
                id: txId,
                title: `${h.name} — ${type}`,
                type: isIncome ? 'income' : 'expense',
                amount: convertedAmount,
                categoryId: isIncome ? 'cat-investments' : 'cat-invest',
                date, notes: note, accountId
            });
        }
    }

    state.investments.activity.push({
        id: makeId('ia'), holdingId: h.id, type, units, pricePerUnit: price,
        amount, fee, date, note, txId, realizedPL
    });
    touchStreak();
    saveData();
    closeActivityModal();
    renderInvestmentsView();
    updateDashboard();
    if (document.getElementById('view-transactions').classList.contains('active')) renderTransactionsList();
    showToast(`${type[0].toUpperCase() + type.slice(1)} recorded`, 'success');
});

// --- Subscription detection (derived, read-only) ---
function detectSubscriptions() {
    const norm = (s) => s.toLowerCase().replace(/[0-9]+/g, '').replace(/\s+/g, ' ').trim();
    const groups = {};
    state.transactions.filter(t => t.type === 'expense').forEach(t => {
        const key = norm(t.title || '');
        if (!key) return;
        (groups[key] = groups[key] || []).push(t);
    });
    const subs = [];
    Object.values(groups).forEach(txs => {
        const months = new Set(txs.map(t => (t.date || '').slice(0, 7)));
        if (months.size < 2) return;
        const amounts = txs.map(t => t.amount);
        const mean = amounts.reduce((a, b) => a + b, 0) / amounts.length;
        if (mean <= 0 || (Math.max(...amounts) - Math.min(...amounts)) / mean > 0.35) return;
        const latest = txs.slice().sort((a, b) => new Date(b.date) - new Date(a.date))[0];
        subs.push({ title: latest.title, monthly: mean, count: txs.length, last: latest.date, categoryId: latest.categoryId });
    });
    return subs.sort((a, b) => b.monthly - a.monthly);
}

function renderSubscriptions() {
    const box = document.getElementById('subscriptions-list');
    if (!box) return;
    const subs = detectSubscriptions();
    if (subs.length === 0) {
        box.innerHTML = placeholder('fa-rotate', 'No recurring charges spotted yet — they show up once a similar expense repeats across 2+ months.');
        return;
    }
    const total = subs.reduce((s, x) => s + x.monthly, 0);
    box.innerHTML = subs.map((s, i) => {
        const cat = catById(s.categoryId);
        const tracked = state.recurringExpenses.some(b => b.name.toLowerCase().trim() === s.title.toLowerCase().trim());
        return `<div class="subscription-row">
            <span class="subscription-icon" style="background:${cat.color}15;color:${cat.color}"><i class="${cat.icon}"></i></span>
            <span class="subscription-name">${escapeHtml(s.title)}</span>
            <span class="subscription-meta">${s.count}&times; &bull; last ${shortDate(s.last)}</span>
            <span class="subscription-amount">${formatNaira(s.monthly)}/mo</span>
            ${tracked
                ? `<span class="pill pill-muted">tracked</span>`
                : `<button class="btn btn-outline btn-sm" onclick="trackSubscription(${i})">Track as a bill</button>`}
        </div>`;
    }).join('') + `<div class="subscription-total">≈ ${formatNaira(total)}/month &bull; ${formatNaira(total * 12)}/year on recurring charges</div>`;
}

window.trackSubscription = function(index) {
    const s = detectSubscriptions()[index];
    if (!s) return;
    openRecurringExpenseModal(null, {
        name: s.title, amount: s.monthly, categoryId: s.categoryId, cadence: 'monthly'
    });
};

// ============================================================================
//  Milestone 3 — cash accounts / net worth, monthly review, reminders
// ============================================================================

// --- Net Worth view + accounts ---
function sparklineSVG(values, w = 260, h = 44) {
    if (values.length < 2) return '';
    const min = Math.min(...values), max = Math.max(...values);
    const range = max - min || 1;
    const pts = values.map((v, i) => {
        const x = (i / (values.length - 1)) * w;
        const y = h - ((v - min) / range) * (h - 4) - 2;
        return `${x.toFixed(1)},${y.toFixed(1)}`;
    }).join(' ');
    const up = values[values.length - 1] >= values[0];
    return `<svg class="nw-sparkline" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true">
        <polyline points="${pts}" fill="none" stroke="${up ? 'var(--color-success)' : 'var(--color-danger)'}" stroke-width="2" stroke-linejoin="round" />
    </svg>`;
}

function renderNetWorthView() {
    renderNetWorthBreakdown();
    renderAccountsList();
    renderTransfersHistory();
}

function renderNetWorthBreakdown() {
    const box = document.getElementById('networth-breakdown');
    if (!box) return;
    const b = netWorthBreakdown();
    const line = (label, value) => `
        <div class="nw-line">
            <span class="nw-line-label">${label}</span>
            <span class="nw-line-value ${value < 0 ? 'text-danger' : ''}">${value < 0 ? '−' : ''}${formatNaira(Math.abs(value))}</span>
        </div>`;
    const history = state.netWorthHistory.map(s => s.value);
    box.innerHTML = `
        <div class="nw-total">
            <span class="nw-total-label">Net worth today</span>
            <span class="nw-total-value">${formatNaira(b.total)}</span>
        </div>
        ${history.length >= 2 ? sparklineSVG(history) : ''}
        <div class="nw-lines">
            ${line('Cash accounts', b.cash)}
            ${b.held ? line(b.held > 0 ? 'Held for others' : 'Spent for others, owed back', -b.held) : ''}
            ${line('Investments', b.invest)}
            ${line('Savings goals', b.savings)}
            ${line('Owed to you', b.owedToMe)}
            ${line('Debts you owe', -b.iOwe)}
        </div>
        ${portfolioTotals().missingRate ? `<div class="nw-cap-msg subtle">Investments total excludes USD holdings until a ₦/$ rate is set on the Investments page.</div>` : ''}
    `;
}

const ACC_ICON = { bank: 'fa-building-columns', cash: 'fa-wallet', mobile: 'fa-mobile-screen', other: 'fa-piggy-bank' };

function renderAccountsList() {
    const box = document.getElementById('accounts-list');
    if (!box) return;
    box.innerHTML = '';
    if (state.accounts.length === 0) {
        box.innerHTML = placeholder('fa-building-columns', 'No accounts yet. Add your bank, cash and mobile-money balances to track net worth.');
        return;
    }
    state.accounts.slice().sort((a, b) => (a.archived === b.archived ? 0 : a.archived ? 1 : -1)).forEach(acc => {
        const bal = accountBalance(acc);
        const primary = state.settings.primaryAccountId === acc.id;
        const held = heldInAccount(acc.id);
        const card = document.createElement('div');
        card.className = 'account-card glass-card' + (acc.archived ? ' is-complete' : '');
        card.innerHTML = `
            <div class="account-head">
                <div class="account-icon"><i class="fa-solid ${ACC_ICON[acc.type] || 'fa-wallet'}"></i></div>
                <div class="account-title">
                    <span class="account-name">${escapeHtml(acc.name)} ${primary ? '<span class="pill pill-muted">primary</span>' : ''}${acc.archived ? ' <span class="pill pill-muted">archived</span>' : ''}</span>
                    <span class="account-meta">${acc.type} &bull; opened at ${formatNaira(acc.openingBalance)}</span>
                </div>
                <span class="account-balance ${bal < 0 ? 'text-danger' : ''}">${formatNaira(bal)}</span>
            </div>
            ${held > 0 ? `<div class="account-split">
                <span>Yours <strong class="${bal < held ? 'text-danger' : ''}">${bal < held ? '−' : ''}${formatNaira(Math.abs(bal - held))}</strong></span>
                <span>Held for others <strong>${formatNaira(held)}</strong></span>
            </div>` : ''}
            <div class="account-actions">
                ${primary || acc.archived ? '' : `<button class="btn btn-outline btn-sm" onclick="setPrimaryAccount('${acc.id}')">Set primary</button>`}
                <button class="btn btn-outline btn-sm" onclick="openAccountModal('${acc.id}')"><i class="fa-solid fa-pen"></i> Edit</button>
                <button class="btn-action btn-action-delete" onclick="deleteAccount('${acc.id}')" title="Delete"><i class="fa-solid fa-trash-can"></i></button>
            </div>
        `;
        box.appendChild(card);
    });
}

window.setPrimaryAccount = function(id) {
    state.settings.primaryAccountId = id;
    saveData();
    renderNetWorthView();
    showToast('Primary account updated', 'success');
};

window.deleteAccount = async function(id) {
    const heldHere = state.held.flatMap(p => p.entries).filter(e => e.accountId === id);
    const linked = state.transactions.filter(t => t.accountId === id).length + heldHere.length;
    if (linked > 0) {
        if (!await confirmDialog({ message: `${linked} transaction(s) are assigned to this account. Deleting it leaves them unassigned (amounts untouched). Continue?` })) return;
        state.transactions.forEach(t => { if (t.accountId === id) t.accountId = null; });
        heldHere.forEach(e => { e.accountId = null; e.preCounted = false; });
    } else if (!await confirmDialog({ message: 'Delete this account?' })) {
        return;
    }
    state.accounts = state.accounts.filter(a => a.id !== id);
    if (state.settings.primaryAccountId === id) state.settings.primaryAccountId = null;
    saveData();
    renderNetWorthView();
    updateDashboard();
    showToast('Account removed', 'success');
};

const accountModal = document.getElementById('account-modal');
let editingAccountId = null;

function openAccountModal(id = null) {
    const a = id ? state.accounts.find(x => x.id === id) : null;
    editingAccountId = a ? a.id : null;
    document.getElementById('account-modal-title').textContent = a ? 'Edit Account' : 'Add Account';
    document.getElementById('acc-name').value = a ? a.name : '';
    document.getElementById('acc-type').value = a ? a.type : 'bank';
    document.getElementById('acc-opening').value = a ? a.openingBalance : '';
    document.getElementById('acc-notes').value = a ? (a.notes || '') : '';
    document.getElementById('acc-archived').checked = a ? Boolean(a.archived) : false;
    document.getElementById('acc-archived-row').hidden = !a;
    accountModal.classList.add('active');
}
window.openAccountModal = openAccountModal;
function closeAccountModal() { accountModal.classList.remove('active'); editingAccountId = null; }

document.getElementById('account-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const name = document.getElementById('acc-name').value.trim();
    const type = document.getElementById('acc-type').value;
    const openingBalance = parseFloat(document.getElementById('acc-opening').value);
    const notes = document.getElementById('acc-notes').value.trim();
    const archived = document.getElementById('acc-archived').checked;
    if (!name || isNaN(openingBalance)) {
        showToast('Enter a name and an opening balance (0 is fine)', 'danger');
        return;
    }
    if (editingAccountId) {
        const a = state.accounts.find(x => x.id === editingAccountId);
        if (a) Object.assign(a, { name, type, openingBalance, notes, archived });
    } else {
        const acc = { id: makeId('acc'), name, type, openingBalance, currency: 'NGN', notes, archived: false };
        state.accounts.push(acc);
        if (!state.settings.primaryAccountId) state.settings.primaryAccountId = acc.id;
    }
    saveData();
    closeAccountModal();
    renderNetWorthView();
    updateDashboard();
    showToast('Account saved', 'success');
});

// --- Transfer funds between cash accounts ---
const transferModal = document.getElementById('transfer-modal');

function openTransferModal() {
    const eligible = state.accounts.filter(a => !a.archived);
    if (eligible.length < 2) {
        showToast('Add at least two accounts before transferring funds', 'danger');
        return;
    }
    exitMoneyReview(document.getElementById('transfer-form'));
    const fromSelect = document.getElementById('transfer-from');
    const toSelect = document.getElementById('transfer-to');
    const optionsHtml = eligible.map(a => `<option value="${a.id}">${escapeHtml(a.name)}</option>`).join('');
    fromSelect.innerHTML = optionsHtml;
    toSelect.innerHTML = optionsHtml;
    toSelect.selectedIndex = 1;
    document.getElementById('transfer-amount').value = '';
    document.getElementById('transfer-date').value = todayISO();
    document.getElementById('transfer-notes').value = '';
    transferModal.classList.add('active');
}
window.openTransferModal = openTransferModal;
function closeTransferModal() { transferModal.classList.remove('active'); }

document.getElementById('btn-transfer-funds').addEventListener('click', openTransferModal);

document.getElementById('transfer-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const form = e.target;
    const fromSelect = document.getElementById('transfer-from');
    const toSelect = document.getElementById('transfer-to');
    const fromAccountId = fromSelect.value;
    const toAccountId = toSelect.value;
    const amount = parseFloat(document.getElementById('transfer-amount').value);
    const date = document.getElementById('transfer-date').value;
    const notes = document.getElementById('transfer-notes').value.trim();
    if (fromAccountId === toAccountId) {
        showToast('Choose two different accounts', 'danger');
        return;
    }
    if (!date || isNaN(amount) || amount <= 0) {
        showToast('Enter a valid amount and date', 'danger');
        return;
    }
    if (!form.classList.contains('reviewing')) {
        enterMoneyReview(form, [
            { label: 'From', value: fromSelect.selectedOptions[0].text },
            { label: 'To', value: toSelect.selectedOptions[0].text },
            { label: 'Amount', value: formatNaira(amount), emphasis: true },
            { label: 'Date', value: shortDate(date) },
        ]);
        return;
    }
    exitMoneyReview(form);
    state.transfers.push({ id: makeId('xfer'), fromAccountId, toAccountId, amount, date, notes });
    touchStreak();
    saveData();
    closeTransferModal();
    renderNetWorthView();
    updateDashboard();
    showToast('Funds transferred', 'success');
});

window.deleteTransfer = async function(id) {
    if (!await confirmDialog({ message: 'Delete this transfer? Both account balances will be adjusted back.' })) return;
    state.transfers = state.transfers.filter(t => t.id !== id);
    saveData();
    renderNetWorthView();
    updateDashboard();
    showToast('Transfer removed', 'success');
};

function renderTransfersHistory() {
    const wrap = document.getElementById('transfers-history-wrap');
    const box = document.getElementById('transfers-history');
    if (!wrap || !box) return;
    if (state.transfers.length === 0) {
        wrap.hidden = true;
        box.innerHTML = '';
        return;
    }
    wrap.hidden = false;
    const sorted = [...state.transfers].sort((a, b) => new Date(b.date) - new Date(a.date));
    box.innerHTML = sorted.map(t => {
        const from = accountById(t.fromAccountId);
        const to = accountById(t.toAccountId);
        return `
            <div class="transfer-row">
                <div class="transfer-icon"><i class="fa-solid fa-right-left"></i></div>
                <div class="transfer-title">
                    <span class="transfer-name">${escapeHtml(from ? from.name : 'Deleted account')} &rarr; ${escapeHtml(to ? to.name : 'Deleted account')}</span>
                    <span class="transfer-meta">${shortDate(t.date)}${t.notes ? ` &bull; ${escapeHtml(t.notes)}` : ''}</span>
                </div>
                <span class="transfer-amount">${formatNaira(t.amount)}</span>
                <button class="btn-action btn-action-delete" onclick="deleteTransfer('${t.id}')" title="Delete"><i class="fa-solid fa-trash-can"></i></button>
            </div>
        `;
    }).join('');
}

// ============================================================================
//  Learn — money habits, wealth creation, books & business/income insight
//  Fully offline: a curated resource library plus a personalized "insights"
//  engine built from data already tracked elsewhere in the app. No network
//  calls — consistent with this app's "connects to no remote servers" claim.
// ============================================================================

const LEARN_RESOURCES = [
    { id: 'book-psych-money', type: 'book', category: 'habits', icon: 'fa-solid fa-book-open',
      title: 'The Psychology of Money', author: 'Morgan Housel',
      blurb: 'Short lessons on how emotions, ego and luck shape money decisions more than spreadsheets do.',
      link: 'https://www.goodreads.com/book/show/41881472' },
    { id: 'book-your-money-life', type: 'book', category: 'habits', icon: 'fa-solid fa-book-open',
      title: 'Your Money or Your Life', author: 'Vicki Robin & Joe Dominguez',
      blurb: 'Reframes spending as trading hours of your life, and shows how to reclaim them.',
      link: 'https://www.goodreads.com/book/show/3234451' },
    { id: 'book-total-money-makeover', type: 'book', category: 'habits', icon: 'fa-solid fa-book-open',
      title: 'The Total Money Makeover', author: 'Dave Ramsey',
      blurb: 'A blunt, step-by-step plan for killing debt and building an emergency fund.',
      link: 'https://www.goodreads.com/book/show/28881' },
    { id: 'principle-pay-yourself-first', type: 'principle', category: 'habits', icon: 'fa-solid fa-piggy-bank',
      title: 'Pay Yourself First', author: 'Classic principle',
      blurb: 'Move savings out the moment income lands, before it has a chance to be spent.', link: null },
    { id: 'principle-50-30-20', type: 'principle', category: 'habits', icon: 'fa-solid fa-scale-balanced',
      title: 'The 50/30/20 Rule', author: 'Budgeting framework',
      blurb: 'A simple split: 50% needs, 30% wants, 20% savings/debt payoff — a sanity check, not a law.', link: null },
    { id: 'principle-emergency-fund', type: 'principle', category: 'habits', icon: 'fa-solid fa-umbrella',
      title: 'Build a 3-6 Month Emergency Fund', author: 'Classic principle',
      blurb: 'Cash set aside for job loss or emergencies so a bad month never becomes a debt spiral.', link: null },

    { id: 'book-rich-dad', type: 'book', category: 'wealth', icon: 'fa-solid fa-book-open',
      title: 'Rich Dad Poor Dad', author: 'Robert Kiyosaki',
      blurb: 'The classic case for acquiring assets that pay you, instead of liabilities that cost you.',
      link: 'https://www.goodreads.com/book/show/69571' },
    { id: 'book-millionaire-next-door', type: 'book', category: 'wealth', icon: 'fa-solid fa-book-open',
      title: 'The Millionaire Next Door', author: 'Thomas J. Stanley & William D. Danko',
      blurb: 'Research on how most real millionaires live well below their means, not flashy at all.',
      link: 'https://www.goodreads.com/book/show/998.The_Millionaire_Next_Door' },
    { id: 'book-simple-path-wealth', type: 'book', category: 'wealth', icon: 'fa-solid fa-book-open',
      title: 'The Simple Path to Wealth', author: 'JL Collins',
      blurb: 'A no-nonsense case for low-cost index investing and financial independence.',
      link: 'https://www.goodreads.com/book/show/17851031' },
    { id: 'principle-compound-interest', type: 'principle', category: 'wealth', icon: 'fa-solid fa-chart-line',
      title: 'Compound Interest Rewards Time', author: 'Classic principle',
      blurb: 'Starting small and early usually beats starting big and late — time is the real multiplier.', link: null },
    { id: 'principle-diversify', type: 'principle', category: 'wealth', icon: 'fa-solid fa-layer-group',
      title: "Don't Put All Eggs in One Basket", author: 'Classic principle',
      blurb: 'Spreading savings across cash, investments and goals cushions any single bad outcome.', link: null },
    { id: 'principle-net-worth-tracking', type: 'principle', category: 'wealth', icon: 'fa-solid fa-scale-balanced',
      title: 'Track Net Worth, Not Just Income', author: 'Classic principle',
      blurb: 'A high salary with high debt can be worth less than a modest salary with real savings.', link: null },

    { id: 'book-lean-startup', type: 'book', category: 'business', icon: 'fa-solid fa-book-open',
      title: 'The Lean Startup', author: 'Eric Ries',
      blurb: 'Build a small version fast, test it on real customers, and adjust before spending big.',
      link: 'https://www.goodreads.com/book/show/10127019' },
    { id: 'book-e-myth', type: 'book', category: 'business', icon: 'fa-solid fa-book-open',
      title: 'The E-Myth Revisited', author: 'Michael E. Gerber',
      blurb: 'Why working *in* a business differs from building one that runs without you.',
      link: 'https://www.goodreads.com/book/show/331535' },
    { id: 'book-4-hour-workweek', type: 'book', category: 'business', icon: 'fa-solid fa-book-open',
      title: 'The 4-Hour Workweek', author: 'Tim Ferriss',
      blurb: 'Questions the default of trading all your time for a paycheck; ideas on automation and outsourcing.',
      link: 'https://www.goodreads.com/book/show/368593' },
    { id: 'principle-solve-a-problem', type: 'principle', category: 'business', icon: 'fa-solid fa-lightbulb',
      title: 'Businesses Solve Problems, Not Sell Products', author: 'Classic principle',
      blurb: 'Start from a real, specific pain point someone already has and will pay to remove.', link: null },
    { id: 'principle-start-small', type: 'principle', category: 'business', icon: 'fa-solid fa-seedling',
      title: 'Start Before You Feel Ready', author: 'Classic principle',
      blurb: 'A small paying customer today teaches more than a perfect plan that never launches.', link: null },

    { id: 'book-i-will-teach', type: 'book', category: 'income', icon: 'fa-solid fa-book-open',
      title: 'I Will Teach You to Be Rich', author: 'Ramit Sethi',
      blurb: 'Practical scripts for negotiating pay, automating savings and investing without obsessing.',
      link: 'https://www.goodreads.com/book/show/79509' },
    { id: 'principle-multiple-streams', type: 'principle', category: 'income', icon: 'fa-solid fa-money-bill-trend-up',
      title: 'Build More Than One Income Stream', author: 'Classic principle',
      blurb: 'A side skill, a small side hustle or rental income adds resilience if a main job wavers.', link: null },
    { id: 'principle-negotiate-pay', type: 'principle', category: 'income', icon: 'fa-solid fa-handshake',
      title: 'Negotiate Pay, Don’t Just Accept It', author: 'Classic principle',
      blurb: 'A raise or a fair rate compounds every year after — most offers have more room than assumed.', link: null },
    { id: 'principle-invest-in-skills', type: 'principle', category: 'income', icon: 'fa-solid fa-graduation-cap',
      title: 'Invest in Skills That Raise Your Ceiling', author: 'Classic principle',
      blurb: 'A skill that raises your earning power usually outperforms most financial investments early on.', link: null }
];

const LEARN_TIPS = [
    'Automate a small transfer to savings the day you get paid — before you can spend it.',
    'Track every naira for one month; awareness alone tends to cut wasteful spending.',
    'Before a non-essential purchase, wait 24 hours. Most urges fade.',
    'An emergency fund isn’t about earning returns — it’s about buying you options when life goes sideways.',
    'Debt with the highest interest rate costs you the most every day it lingers — target it first.',
    'Net worth (what you own minus what you owe) tells a truer story than your salary alone.',
    'Review your subscriptions every few months; small recurring charges add up quietly.',
    'A budget isn’t a cage — it’s a plan for your money to do what you actually want.',
    'The best investment return usually comes from paying off high-interest debt first.',
    'Income is a lever: a raise, a side skill or a small business can move your numbers faster than cutting costs alone.',
    'Small, boring, consistent saving beats sporadic, dramatic saving almost every time.',
    'Lifestyle creep — spending more just because you earn more — quietly erases raises. Notice it.',
    'Read one page of a personal-finance book today; the compounding is in the habit, not the volume.',
    'Separate "needs" from "wants" honestly before you budget them — most overspending hides in "wants."',
    'A goal with a deadline and a number ("₦500,000 by December") beats a vague wish to "save more."',
    'Every skill you build is an asset that can’t be repossessed.',
    'Insure the big risks (health, major assets) so one bad event can’t undo years of saving.',
    'Negotiate once a year — for pay, rent, or a recurring bill. Most people never ask.',
    'The first ₦10,000 saved is the hardest; it proves to you that saving is possible at all.',
    'Diversify: cash, savings goals and investments each play a different role — none belongs alone.',
    'A side income stream doesn’t need to replace your job to be worth building.',
    'Spend consciously on what you value, and cut ruthlessly on what you don’t — that’s the whole game.',
    'Write down your "why" for saving. A goal tied to a reason survives temptation better than a number alone.',
    'Compounding rewards patience: money invested early has more time to grow than money invested late.'
];

let selectedLearnCategory = 'all';

function dayOfYear(d) {
    const start = new Date(d.getFullYear(), 0, 0);
    return Math.floor((d - start) / 86400000);
}

function tipOfTheDay() {
    return LEARN_TIPS[dayOfYear(new Date()) % LEARN_TIPS.length];
}

function renderTipBanner(elId, showLink = true) {
    const box = document.getElementById(elId);
    if (!box) return;
    box.innerHTML = `
        <div class="reminders-head">
            <span><i class="fa-solid fa-lightbulb"></i> Tip of the day: ${escapeHtml(tipOfTheDay())}</span>
            ${showLink ? `<button class="btn btn-text btn-sm" id="${elId}-goto-learn">Learn <i class="fa-solid fa-chevron-right"></i></button>` : ''}
        </div>
    `;
    // Rendered dynamically, so it misses the page-load-time [data-goto] wiring — wire it directly.
    const link = document.getElementById(`${elId}-goto-learn`);
    if (link) link.addEventListener('click', () => switchToTab('learn'));
}

// Personalized callouts built entirely from data already tracked in this app —
// no AI/network call, just thresholds over numbers the Dashboard already shows.
function computeMoneyInsights() {
    const insights = [];

    const { need, want, total } = monthExpensesByPriority();
    if (total > 0) {
        const wantPct = Math.round((want / total) * 100);
        if (wantPct > 40) {
            insights.push({ tone: 'warn', label: 'Needs vs Wants', value: `${wantPct}% Wants`,
                sub: 'The 50/30/20 rule suggests keeping wants nearer 30% of spending.' });
        } else {
            insights.push({ tone: 'good', label: 'Needs vs Wants', value: `${wantPct}% Wants`,
                sub: 'Comfortably inside the 50/30/20 guideline — keep it up.' });
        }
    }

    const { income, expense } = monthTotals();
    if (income > 0) {
        const savingsRate = Math.round(((income - expense) / income) * 100);
        insights.push({
            tone: savingsRate >= 20 ? 'good' : (savingsRate >= 0 ? 'warn' : 'bad'),
            label: 'Savings Rate', value: `${savingsRate}%`,
            sub: savingsRate >= 20
                ? 'At or above the classic 20% savings target for this month.'
                : savingsRate >= 0
                    ? 'Below the classic 20% target — even a small automatic transfer helps.'
                    : 'Spending exceeded income this month — worth a closer look at your transactions.'
        });
    }

    const activeDebts = state.debts.filter(d => d.kind === 'iOwe' && d.status === 'active');
    if (activeDebts.length > 0) {
        const remaining = activeDebts.reduce((s, d) => s + debtRemaining(d), 0);
        const paid = activeDebts.reduce((s, d) => s + debtPaid(d), 0);
        insights.push({ tone: 'warn', label: 'Debt Remaining', value: formatNaira(remaining),
            sub: paid > 0 ? `${formatNaira(paid)} already paid down — the highest-interest debt first pays off fastest.` : 'Target the highest-interest debt first — it costs you the most every day it lingers.' });
    }

    const activeGoals = state.goals.filter(g => g.status === 'active');
    if (activeGoals.length === 0) {
        insights.push({ tone: 'warn', label: 'Savings Goals', value: 'None yet',
            sub: 'Consider starting with a 3-6 month emergency fund goal.' });
    }

    const streak = computeStreak();
    if (streak.current >= 3) {
        insights.push({ tone: 'good', label: 'Consistency', value: `${streak.current}-day streak`,
            sub: 'Awareness compounds — logging regularly is half of good money management.' });
    }

    const safe = computeSafeToSpend();
    if (safe.safeMonth < 0) {
        insights.push({ tone: 'bad', label: 'This Month’s Pace', value: formatNaira(Math.abs(safe.safeMonth)),
            sub: 'Spending is ahead of income and budgets for this month.' });
    }

    return insights;
}

function renderLearnInsights() {
    const box = document.getElementById('learn-insights-list');
    if (!box) return;
    const insights = computeMoneyInsights();
    const cards = insights.length > 0
        ? insights
        : [0, 1, 2].map(i => ({ tone: 'good', label: 'Tip', value: '', sub: LEARN_TIPS[(dayOfYear(new Date()) + i) % LEARN_TIPS.length] }));
    box.innerHTML = cards.map(c => `
        <div class="today-tile today-${c.tone}">
            <span class="today-label">${escapeHtml(c.label)}</span>
            ${c.value ? `<span class="today-value">${escapeHtml(c.value)}</span>` : ''}
            <span class="today-sub">${escapeHtml(c.sub)}</span>
        </div>
    `).join('');
}

function resourceCard(r) {
    const typeLabel = r.type === 'book' ? 'Book' : r.type === 'article' ? 'Article' : 'Principle';
    return `
        <div class="settings-option-card">
            <div class="option-icon text-primary"><i class="${r.icon}"></i></div>
            <span class="pill pill-muted">${typeLabel}</span>
            <h3>${escapeHtml(r.title)}</h3>
            <p>${escapeHtml(r.author)} — ${escapeHtml(r.blurb)}</p>
            ${r.link ? `<a class="btn btn-outline" href="${r.link}" target="_blank" rel="noopener">Learn More <i class="fa-solid fa-arrow-up-right-from-square"></i></a>` : ''}
        </div>
    `;
}

function renderLearnResources() {
    const box = document.getElementById('learn-resources-grid');
    if (!box) return;
    const items = selectedLearnCategory === 'all'
        ? LEARN_RESOURCES
        : LEARN_RESOURCES.filter(r => r.category === selectedLearnCategory);
    box.innerHTML = items.map(resourceCard).join('');
}

document.querySelectorAll('#learn-category-tabs .sub-tab-btn').forEach(btn => {
    btn.addEventListener('click', () => {
        document.querySelectorAll('#learn-category-tabs .sub-tab-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        selectedLearnCategory = btn.getAttribute('data-learn-category');
        renderLearnResources();
    });
});

function renderLearnView() {
    renderTipBanner('learn-tip-banner', false);
    renderLearnInsights();
    renderLearnResources();
}

// --- Monthly review ---
const reviewModal = document.getElementById('review-modal');
let reviewMonthKey = null;

function monthLabel(key) {
    const [y, m] = key.split('-').map(Number);
    return new Date(y, m - 1, 1).toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
}

function monthReviewStats(key) {
    const [y, m] = key.split('-').map(Number);
    const year = y, month = m - 1;
    const inMonth = tx => { const d = new Date(tx.date); return d.getFullYear() === year && d.getMonth() === month; };
    let income = 0, expense = 0, need = 0, want = 0;
    const byCat = {};
    state.transactions.filter(inMonth).forEach(tx => {
        if (tx.type === 'income') { income += tx.amount; return; }
        expense += tx.amount;
        byCat[tx.categoryId] = (byCat[tx.categoryId] || 0) + tx.amount;
        if (catById(tx.categoryId).priority === 'want') want += tx.amount; else need += tx.amount;
    });
    const prev = new Date(year, month - 1, 1);
    const pByCat = {};
    state.transactions.forEach(tx => {
        const d = new Date(tx.date);
        if (tx.type === 'expense' && d.getFullYear() === prev.getFullYear() && d.getMonth() === prev.getMonth())
            pByCat[tx.categoryId] = (pByCat[tx.categoryId] || 0) + tx.amount;
    });
    const prevHadData = Object.keys(pByCat).length > 0;
    const topCats = Object.entries(byCat).sort((a, b) => b[1] - a[1]).slice(0, 5)
        .map(([id, amt]) => ({ id, amt, delta: prevHadData ? amt - (pByCat[id] || 0) : 0 }));
    const budgets = Object.keys(state.budgets).map(id => ({ id, limit: state.budgets[id], spent: byCat[id] || 0 }));
    const goalContribs = state.goals.reduce((s, g) =>
        s + g.contributions.filter(c => { const d = new Date(c.date); return d.getFullYear() === year && d.getMonth() === month; })
            .reduce((x, c) => x + c.amount, 0), 0);
    const savingsRate = income > 0 ? Math.round((income - expense) / income * 100) : 0;
    const biggestWant = Object.entries(byCat).filter(([id]) => catById(id).priority === 'want').sort((a, b) => b[1] - a[1])[0];
    return { income, expense, net: income - expense, savingsRate, need, want, topCats, budgets, goalContribs, biggestWant };
}

function openReviewModal(key) {
    const now = new Date();
    reviewMonthKey = key || monthKey(new Date(now.getFullYear(), now.getMonth() - 1, 1));
    renderReviewModal();
    reviewModal.classList.add('active');
}
window.openReviewModal = openReviewModal;
function closeReviewModal() { reviewModal.classList.remove('active'); reviewMonthKey = null; }

function renderReviewModal() {
    const s = monthReviewStats(reviewMonthKey);
    document.getElementById('review-modal-title').textContent = `Review — ${monthLabel(reviewMonthKey)}`;
    const kept = s.budgets.filter(b => b.spent <= b.limit).length;
    document.getElementById('review-body').innerHTML = `
        <div class="review-grid">
            <div><span class="pm-label">Income</span><span class="pm-value text-success">${formatNaira(s.income)}</span></div>
            <div><span class="pm-label">Spending</span><span class="pm-value text-danger">${formatNaira(s.expense)}</span></div>
            <div><span class="pm-label">Net</span><span class="pm-value ${s.net >= 0 ? 'text-success' : 'text-danger'}">${s.net >= 0 ? '+' : '−'}${formatNaira(Math.abs(s.net))}</span></div>
            <div><span class="pm-label">Savings rate</span><span class="pm-value">${s.savingsRate}%</span></div>
        </div>
        <h4>Top spending</h4>
        <ul class="review-list">
            ${s.topCats.length ? s.topCats.map(c => `
                <li><span>${escapeHtml(catById(c.id).name)}</span>
                    <span>${formatNaira(c.amt)}<span class="${c.delta > 0 ? 'text-danger' : 'text-success'}">${c.delta === 0 ? '' : ` <i class="fa-solid fa-caret-${c.delta > 0 ? 'up' : 'down'}" aria-hidden="true"></i> ${c.delta > 0 ? '+' : '−'}${formatNaira(Math.abs(c.delta))}`}</span></span>
                </li>`).join('') : '<li class="subtle">No spending recorded.</li>'}
        </ul>
        ${s.budgets.length ? `<p class="subtle">Kept ${kept} of ${s.budgets.length} budget${s.budgets.length > 1 ? 's' : ''}.</p>` : ''}
        <div class="review-callouts">
            <p><i class="fa-solid fa-piggy-bank"></i> Put <strong>${formatNaira(s.goalContribs)}</strong> toward goals this month.</p>
            ${s.biggestWant ? `<p><i class="fa-solid fa-triangle-exclamation"></i> Biggest discretionary spend: <strong>${escapeHtml(catById(s.biggestWant[0]).name)}</strong> (${formatNaira(s.biggestWant[1])}).</p>` : ''}
            <p><i class="fa-solid fa-scale-balanced"></i> Needs ${formatNaira(s.need)} &bull; Wants ${formatNaira(s.want)}.</p>
        </div>
    `;
    const existing = state.reviews.find(r => r.month === reviewMonthKey);
    document.getElementById('review-note').value = existing ? existing.note : '';
}

document.getElementById('review-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const note = document.getElementById('review-note').value.trim();
    const existing = state.reviews.find(r => r.month === reviewMonthKey);
    if (existing) existing.note = note;
    else state.reviews.push({ id: makeId('rev'), month: reviewMonthKey, note, createdDate: todayISO() });
    saveData();
    closeReviewModal();
    updateDashboard();
    showToast('Review saved', 'success');
});

// --- Reminders banner ---
function computeAttentionItems() {
    const items = [];
    state.incomeSources.forEach(s => {
        if (incomeSourceMeta(s).due) items.push({ icon: 'fa-money-bill-trend-up', text: `${s.name} — income due to log`, tab: 'income' });
    });
    state.recurringExpenses.forEach(b => {
        const m = incomeSourceMeta(b);
        if (!m.due) return;
        const od = -daysUntil(m.next.toISOString().split('T')[0]);
        items.push({ icon: 'fa-file-invoice-dollar', text: `${b.name} — bill ${od > 0 ? `${od}d overdue` : 'due'}`, tab: 'income' });
    });
    state.debts.filter(d => d.status === 'active' && d.dueDate).forEach(d => {
        const dn = daysUntil(d.dueDate);
        if (d.kind === 'owedToMe' && dn < 0) items.push({ icon: 'fa-hand-holding-dollar', text: `${d.counterparty || d.name} is ${-dn}d late repaying you`, tab: 'debts' });
        if (d.kind === 'iOwe' && dn >= 0 && dn <= 3) items.push({ icon: 'fa-hand-holding-dollar', text: `You owe "${d.name}" — due in ${dn}d`, tab: 'debts' });
        // Reminder notifications wait while Steady is in front, relying on this banner.
        if (d.kind === 'iOwe' && dn < 0) items.push({ icon: 'fa-hand-holding-dollar', text: `You owe "${d.name}" — ${-dn}d overdue`, tab: 'debts' });
    });
    const short = heldShortfall();
    if (short > 0) items.push({ icon: 'fa-vault', text: `You've used ${formatNaira(short)} of other people's money`, tab: 'held' });
    const now = new Date();
    if (now.getDate() > 5) {
        const pk = monthKey(new Date(now.getFullYear(), now.getMonth() - 1, 1));
        if (state.transactions.some(t => (t.date || '').slice(0, 7) === pk) && !state.reviews.some(r => r.month === pk)) {
            items.push({ icon: 'fa-clipboard-check', text: `Review ${monthLabel(pk)}`, review: pk });
        }
    }
    const last = [...state.settings.activityDays].sort().pop();
    const gap = last ? -daysUntil(last) : 999;
    if (gap >= 3) items.push({ icon: 'fa-fire', text: `Nothing logged in ${gap === 999 ? 'a while' : gap + ' days'} — log something to keep the habit`, tab: 'transactions' });
    return items;
}

let remindersCache = [];

function renderRemindersBanner() {
    const box = document.getElementById('reminders-banner');
    if (!box) return;
    const items = computeAttentionItems();
    remindersCache = items;
    if (items.length === 0 || state.settings.remindersDismissed === todayISO()) {
        box.hidden = true;
        box.innerHTML = '';
        return;
    }
    box.hidden = false;
    box.innerHTML = `
        <div class="reminders-head">
            <span><i class="fa-solid fa-bell"></i> ${items.length} thing${items.length > 1 ? 's' : ''} need${items.length > 1 ? '' : 's'} your attention</span>
            <button class="reminders-dismiss" aria-label="Dismiss reminders" onclick="dismissReminders()"><i class="fa-solid fa-xmark"></i></button>
        </div>
        <ul class="reminders-list">
            ${items.map((it, i) => `<li${i >= ATTENTION_SHOWN ? ' hidden' : ''}><button type="button" onclick="reminderJump(${i})"><i class="fa-solid ${it.icon}"></i><span>${escapeHtml(it.text)}</span><i class="fa-solid fa-chevron-right"></i></button></li>`).join('')}
        </ul>
        ${items.length > ATTENTION_SHOWN ? `<button type="button" class="attention-more-btn" onclick="showAllReminders(this)">Show ${items.length - ATTENTION_SHOWN} more</button>` : ''}
    `;
}

window.showAllReminders = function(btn) {
    btn.closest('.reminders-banner').querySelectorAll('.reminders-list li[hidden]').forEach(li => { li.hidden = false; });
    btn.remove();
};

window.reminderJump = function(i) {
    const it = remindersCache[i];
    if (!it) return;
    if (it.review) openReviewModal(it.review);
    else if (it.tab) switchToTab(it.tab);
};

window.dismissReminders = function() {
    state.settings.remindersDismissed = todayISO();
    saveData();
    renderRemindersBanner();
};

// --- "More insights" on the dashboard: closed by default, remembers the last choice ---
(function initInsightsPanel() {
    const panel = document.getElementById('dashboard-insights');
    if (!panel) return;
    const KEY = 'steady_insights_open';
    try { panel.open = localStorage.getItem(KEY) === '1'; } catch (e) { /* storage blocked */ }
    // Listen on the summary's click (also fired by Enter/Space) rather than "toggle",
    // which some browsers deliver late or not at all for script-free details.
    panel.querySelector('summary').addEventListener('click', () => {
        const willOpen = !panel.open;
        try { localStorage.setItem(KEY, willOpen ? '1' : '0'); } catch (e) { /* storage blocked */ }
        // Charts drawn while hidden have no size; redraw them once they can be seen.
        if (willOpen) requestAnimationFrame(() => {
            if (categoryChartInstance) categoryChartInstance.resize();
            if (trendChartInstance) trendChartInstance.resize();
        });
    });
})();

// --- "Add" buttons on the new views ---
document.getElementById('btn-add-income-source').addEventListener('click', () => openIncomeSourceModal());
document.getElementById('btn-add-recurring-expense').addEventListener('click', () => openRecurringExpenseModal());
document.getElementById('btn-add-quick-add').addEventListener('click', () => openQuickAddModal());
document.getElementById('btn-add-debt').addEventListener('click', () => openDebtModal());
document.getElementById('btn-add-goal').addEventListener('click', () => openGoalModal());
document.getElementById('btn-add-holding').addEventListener('click', () => openHoldingModal());
document.getElementById('btn-add-account').addEventListener('click', () => openAccountModal());
document.getElementById('btn-open-review').addEventListener('click', () => openReviewModal());

// --- Mobile "More" menu + dashboard "Manage/View" shortcuts ---
document.querySelectorAll('.more-menu-btn').forEach(btn => {
    btn.addEventListener('click', () => switchToTab(btn.getAttribute('data-tab')));
});
document.querySelectorAll('[data-goto]').forEach(btn => {
    btn.addEventListener('click', () => switchToTab(btn.getAttribute('data-goto')));
});

// --- Backdrop / Escape dismissal for the new modals ---
const HABIT_MODALS = [incomeSourceModal, logPaymentModal, quickAddModal, debtModal, debtPaymentModal,
    goalModal, contributeModal, fundGoalsModal, holdingModal, activityModal,
    recurringExpenseModal, accountModal, reviewModal];
HABIT_MODALS.forEach(m => {
    if (!m) return;
    m.addEventListener('click', (e) => {
        if (e.target === m) m.classList.remove('active');
    });
});
document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') HABIT_MODALS.forEach(m => m && m.classList.remove('active'));
});

// --- Modal accessibility: dialog semantics + focus trap + focus restore ---
let modalA11yInstalled = false;
function installModalA11y() {
    if (modalA11yInstalled) return;
    modalA11yInstalled = true;
    const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
    let lastTrigger = null;
    let trapHandler = null;

    function focusables(modal) {
        return [...modal.querySelectorAll(FOCUSABLE)].filter(el => el.offsetParent !== null || el === document.activeElement);
    }

    function openModal(modal) {
        modal.setAttribute('role', 'dialog');
        modal.setAttribute('aria-modal', 'true');
        const h = modal.querySelector('h2');
        if (h) {
            if (!h.id) h.id = (modal.id || 'modal') + '-title';
            modal.setAttribute('aria-labelledby', h.id);
        }
        lastTrigger = document.activeElement;
        const f = focusables(modal);
        const firstField = f.find(el => !el.classList.contains('btn-close-modal'));
        (firstField || f[0] || modal).focus();

        trapHandler = (e) => {
            if (e.key !== 'Tab') return;
            const items = focusables(modal);
            if (items.length === 0) { e.preventDefault(); return; }
            const first = items[0], last = items[items.length - 1];
            if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
            else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
        };
        modal.addEventListener('keydown', trapHandler);
    }

    function closeModal(modal) {
        if (trapHandler) modal.removeEventListener('keydown', trapHandler);
        trapHandler = null;
        if (lastTrigger && typeof lastTrigger.focus === 'function') lastTrigger.focus();
        lastTrigger = null;
    }

    document.querySelectorAll('.modal-overlay').forEach(modal => {
        let wasActive = modal.classList.contains('active');
        new MutationObserver(() => {
            const now = modal.classList.contains('active');
            if (now === wasActive) return;
            wasActive = now;
            if (now) openModal(modal); else closeModal(modal);
        }).observe(modal, { attributes: true, attributeFilter: ['class'] });
    });
}

// --- App Bootstrap ---
window.addEventListener('DOMContentLoaded', () => {
    updateDateDisplay();
    loadData();
    applyTheme();
    if (prefersReducedMotion && window.Chart) Chart.defaults.animation = false;
    snapshotNetWorth();
    saveData();
    populateDropdowns();
    updateDashboard();
    labelIconButtons(document);
    installModalA11y();
});

// --- PWA: register the service worker (app shell caching + offline support) ---
if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
        navigator.serviceWorker.register('sw.js').catch(() => {});
    });
}
