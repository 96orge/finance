// ============================================================================
//  Reminder notifications for bills due and loans overdue (service worker + periodic background sync).
//
//  Loaded after app.js and online.js. Uses app.js globals (state, formatNaira,
//  nextExpectedDate, debtRemaining, switchToTab, ...) and the shared helpers in
//  window.steadyOnline (see the end of online.js).
//
//  Steady has no server, so nothing is pushed and nothing leaves the device:
//   1. This page works out a schedule of reminders from your bills and debts and
//      saves it in IndexedDB (the service worker can't read localStorage). It is
//      worked out again on start-up, after every save and when the settings change.
//   2. sw.js shows the ones that are due: on 'periodicsync' (Chrome/Edge with the
//      app installed, also while Steady is closed) and when this page asks
//      (on start-up, when you switch away or back, and every 15 minutes).
//   3. Tapping a reminder opens Steady on the right page (?tab=... or a message).
//  The settings ({ enabled, leadDays, hour, showAmounts }) are device-local and
//  live in steadyOnline.conn.reminders, never in `state`.
// ============================================================================
(function () {
    'use strict';

    const online = window.steadyOnline;
    const DB_NAME = 'steady-reminders';          // shared with sw.js
    const STORE = 'kv';                          // keys: 'schedule', 'prefs', 'notified'
    const SYNC_TAG = 'steady-reminders';
    const SYNC_MIN_INTERVAL_MS = 12 * 60 * 60 * 1000;
    const CHECK_EVERY_MS = 15 * 60 * 1000;
    const REFRESH_DEBOUNCE_MS = 400;
    const DAY_MS = 24 * 60 * 60 * 1000;
    const HORIZON_DAYS = 90;                     // how far ahead to schedule
    const KEEP_PAST_MS = 30 * DAY_MS;            // drop items older than this
    const OVERDUE_WEEKS = 8;                     // weekly nudges for overdue loans
    const LEAD_OPTIONS = [0, 1, 3];
    const HOUR_OPTIONS = [8, 12, 18];
    const DEFAULT_PREFS = { enabled: false, leadDays: 1, hour: 8, showAmounts: true };

    // ------------------------------------------------------------------
    // Preferences (device-local)
    // ------------------------------------------------------------------
    function normalisePrefs(p) {
        const src = p && typeof p === 'object' ? p : {};
        const lead = Number(src.leadDays);
        const hour = Number(src.hour);
        return {
            enabled: src.enabled === true,
            leadDays: src.leadDays !== undefined && LEAD_OPTIONS.includes(lead) ? lead : DEFAULT_PREFS.leadDays,
            hour: HOUR_OPTIONS.includes(hour) ? hour : DEFAULT_PREFS.hour,
            showAmounts: src.showAmounts !== false
        };
    }
    const getPrefs = () => normalisePrefs(online && online.conn.reminders);

    // ------------------------------------------------------------------
    // Local calendar dates
    // ------------------------------------------------------------------
    function parseLocal(str) {
        const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(str || ''));
        if (!m) return null;
        const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
        return isNaN(d) ? null : d;
    }
    // app.js's nextExpectedDate() parses 'YYYY-MM-DD' as UTC midnight and then moves
    // it in local time; round to the nearest UTC midnight to read back the calendar day.
    function calendarDay(date) {
        if (!(date instanceof Date) || isNaN(date)) return null;
        return parseLocal(new Date(Math.round(date.getTime() / DAY_MS) * DAY_MS).toISOString().slice(0, 10));
    }
    const startOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
    const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
    function addMonthsClamped(d, months, anchorDay) {
        const y = d.getFullYear();
        const m = d.getMonth() + months;
        const last = new Date(y, m + 1, 0).getDate();
        return new Date(y, m, Math.min(anchorDay, last));
    }
    const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const shortDate = (d) => `${d.getDate()} ${MONTHS[d.getMonth()]}`; // '10 Sep', the same in every browser
    const inDays = (n) => (n === 1 ? 'tomorrow' : `in ${n} days`);

    // ------------------------------------------------------------------
    // The schedule: a pure function of the bills, debts, settings and time.
    // data = { recurringExpenses, debts } (from state); returns
    // [{ id, tag, fireAt, until?, title, body, tab }] sorted by fireAt.
    // `id` is one reminder (remembered once shown); `tag` is the thing it is about
    // (one bill payment, one loan), so a newer reminder replaces the older one in
    // the notification tray, and the page can close it once it is dealt with.
    // `until` (optional) is when an item stops being worth showing, e.g. "due
    // tomorrow" once the due day itself has come; sw.js skips it after that.
    // ------------------------------------------------------------------
    function computeSchedule(data, prefs, now) {
        const p = normalisePrefs(prefs);
        if (!p.enabled || !data) return [];
        const nowMs = now instanceof Date ? now.getTime() : (Number.isFinite(now) ? now : Date.now());
        const today = startOfDay(new Date(nowMs));
        const horizon = addDays(today, HORIZON_DAYS);
        const fire = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), p.hour).getTime();
        const oldest = nowMs - KEEP_PAST_MS;
        const latest = fire(horizon);
        const items = [];
        const push = (it) => { if (it.fireAt >= oldest && it.fireAt <= latest) items.push(it); };
        const money = (n) => (p.showAmounts && Number(n) > 0 ? formatNaira(Number(n)) : '');

        // --- Bills ---
        (Array.isArray(data.recurringExpenses) ? data.recurringExpenses : []).forEach((bill) => {
            if (!bill || bill.active === false || !bill.id) return;
            let first;
            try { first = calendarDay(nextExpectedDate(bill)); } catch (e) { first = null; }
            if (!first) return;
            const end = bill.endDate ? parseLocal(bill.endDate) : null;
            const name = String(bill.name || '').trim() || 'A bill';
            const amount = money(bill.amount);
            const action = 'Tap to log it once paid.';
            const anchor = first.getDate();
            const step = CADENCE_DAYS[bill.cadence] || 30;
            const occurrence = (i) => (bill.cadence === 'monthly' ? addMonthsClamped(first, i, anchor) : addDays(first, step * i));

            // `ahead` caps the occurrences from today on; past ones are only stepped
            // over, so a bill that was never logged since long ago still gets reminders.
            for (let i = 0, d = first, ahead = 0; d <= horizon && (!end || d <= end) && ahead < 120 && i < 5000; i++, d = occurrence(i)) {
                if (d >= today) ahead++;
                if (d < today && i > 0) continue; // only the oldest unlogged one counts as overdue
                const base = `bill:${bill.id}:${ymd(d)}`;
                const tag = base;
                if (d >= today) {
                    if (p.leadDays > 0) {
                        const before = addDays(d, -p.leadDays);
                        if (before >= today) {
                            push({
                                id: `${base}:before`, tag, fireAt: fire(before), until: fire(d), tab: 'income',
                                title: `${name} is due ${inDays(p.leadDays)}`,
                                body: amount ? `${amount} on ${shortDate(d)}. ${action}` : `Due on ${shortDate(d)}. ${action}`
                            });
                        }
                    }
                    push({
                        id: `${base}:due`, tag, fireAt: fire(d), until: fire(addDays(d, 1)), tab: 'income',
                        title: `${name} is due today`,
                        body: amount ? `${amount}. ${action}` : action
                    });
                }
                // Still not logged the next day: overdue. Logging it moves lastLoggedDate
                // on, and the schedule is worked out again straight after the save.
                push({
                    id: `${base}:overdue`, tag, fireAt: fire(addDays(d, 1)), until: fire(occurrence(i + 1)), tab: 'income',
                    title: `${name} is overdue`,
                    body: amount ? `${amount} was due on ${shortDate(d)}. ${action}` : `It was due on ${shortDate(d)}. ${action}`
                });
            }
        });

        // --- Debts ---
        (Array.isArray(data.debts) ? data.debts : []).forEach((debt) => {
            if (!debt || debt.status !== 'active' || !debt.dueDate || !debt.id) return;
            if (debt.kind !== 'iOwe' && debt.kind !== 'owedToMe') return;
            const due = parseLocal(debt.dueDate);
            if (!due) return;
            let remaining;
            try { remaining = debtRemaining({ ...debt, payments: Array.isArray(debt.payments) ? debt.payments : [] }); } catch (e) { remaining = Number(debt.originalAmount) || 0; }
            if (!(remaining > 0)) return;
            const who = String(debt.counterparty || '').trim();
            const what = String(debt.name || '').trim() || 'a loan';
            const base = `debt:${debt.id}:${debt.dueDate}:${debt.kind}`;
            const tag = base; // before, due and the weekly nudges replace each other in the tray
            const amount = money(remaining);
            let label, overdueBody;
            if (debt.kind === 'iOwe') {
                label = who ? `Your loan from ${who}` : `Your loan "${what}"`;
                const action = 'Tap to record a payment.';
                overdueBody = amount ? `${amount} left to repay; it was due on ${shortDate(due)}. ${action}` : `It was due on ${shortDate(due)}. ${action}`;
                if (due >= today) {
                    if (p.leadDays > 0) {
                        const before = addDays(due, -p.leadDays);
                        if (before >= today) {
                            push({
                                id: `${base}:before`, tag, fireAt: fire(before), until: fire(due), tab: 'debts',
                                title: `${label} is due ${inDays(p.leadDays)}`,
                                body: amount ? `${amount} left to repay by ${shortDate(due)}. ${action}` : `Due on ${shortDate(due)}. ${action}`
                            });
                        }
                    }
                    push({
                        id: `${base}:due`, tag, fireAt: fire(due), until: fire(addDays(due, 1)), tab: 'debts',
                        title: `${label} is due today`,
                        body: amount ? `${amount} left to repay. ${action}` : action
                    });
                }
            } else {
                label = who ? `${who}'s repayment` : `The repayment for "${what}"`;
                const action = 'Tap to record what you have received.';
                overdueBody = amount ? `${amount} still to collect; it was due on ${shortDate(due)}. ${action}` : `It was due on ${shortDate(due)}. ${action}`;
            }
            for (let n = 1; n <= OVERDUE_WEEKS; n++) {
                const d = addDays(due, 1 + 7 * (n - 1));
                const it = { id: `${base}:${n}`, tag, fireAt: fire(d), title: `${label} is overdue`, body: overdueBody, tab: 'debts' };
                if (n < OVERDUE_WEEKS) it.until = fire(addDays(d, 7)); // the next nudge replaces it
                push(it);
            }
        });

        items.sort((a, b) => a.fireAt - b.fireAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
        return items;
    }

    // ------------------------------------------------------------------
    // IndexedDB (shared with sw.js)
    // ------------------------------------------------------------------
    function openDb() {
        return new Promise((resolve, reject) => {
            const req = indexedDB.open(DB_NAME, 1);
            req.onupgradeneeded = () => {
                if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE);
            };
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error);
        });
    }
    async function withStore(mode, fn) {
        const db = await openDb();
        try {
            return await new Promise((resolve, reject) => {
                const tx = db.transaction(STORE, mode);
                const out = fn(tx.objectStore(STORE));
                tx.oncomplete = () => resolve(typeof out === 'function' ? out() : out);
                tx.onerror = () => reject(tx.error);
                tx.onabort = () => reject(tx.error || new Error('IndexedDB transaction aborted'));
            });
        } finally {
            db.close();
        }
    }
    // Only what the notifications need: no account names, notes or balances.
    function writeSchedule(items, prefs) {
        const clean = (Array.isArray(items) ? items : []).map((it) => {
            const o = { id: String(it.id), tag: String(it.tag || it.id), fireAt: Number(it.fireAt), title: String(it.title), body: String(it.body || ''), tab: String(it.tab || 'dashboard') };
            if (Number.isFinite(it.until)) o.until = it.until;
            return o;
        });
        const p = normalisePrefs(prefs);
        return withStore('readwrite', (store) => {
            store.put({ items: clean, computedAt: Date.now() }, 'schedule');
            store.put(p, 'prefs');
        });
    }
    function readSchedule() {
        return withStore('readonly', (store) => {
            const s = store.get('schedule'), p = store.get('prefs'), n = store.get('notified');
            return () => ({
                items: (s.result && s.result.items) || [],
                computedAt: (s.result && s.result.computedAt) || null,
                prefs: p.result || null,
                notified: n.result || {}
            });
        });
    }

    // Close reminders already in the tray that are no longer in the schedule: the
    // bill was logged, the loan repaid or its date changed, or reminders were turned
    // off. The "N more" summary goes once none of the things it counted are left.
    const SUMMARY_TAG = 'steady-reminders-more';
    async function closeResolved(items) {
        if (!('serviceWorker' in navigator)) return [];
        let reg = null;
        try { reg = await navigator.serviceWorker.getRegistration(); } catch (e) { reg = null; }
        if (!reg || typeof reg.getNotifications !== 'function') return [];
        const live = new Set(items.map((it) => String(it.tag || it.id)));
        const closed = [];
        (await reg.getNotifications()).forEach((n) => {
            let stale = false;
            if (/^(bill|debt):/.test(n.tag)) stale = !live.has(n.tag);
            else if (n.tag === SUMMARY_TAG) {
                const tags = n.data && Array.isArray(n.data.tags) ? n.data.tags : [];
                stale = !tags.some((t) => live.has(t));
            }
            if (stale) { closed.push(n.tag); n.close(); }
        });
        return closed;
    }

    // Work the schedule out again: debounced after saves, refreshNow() for "right now".
    let refreshTimer = null;
    let pending = Promise.resolve();
    function scheduleRefresh() {
        clearTimeout(refreshTimer);
        refreshTimer = setTimeout(refreshNow, REFRESH_DEBOUNCE_MS);
    }
    function refreshNow() {
        clearTimeout(refreshTimer);
        refreshTimer = null;
        pending = pending.then(async () => {
            if (!('indexedDB' in window) || !online) return;
            const prefs = getPrefs();
            if (!prefs.enabled && !online.conn.reminders) return; // never set up: don't create anything
            const items = computeSchedule({ recurringExpenses: state.recurringExpenses, debts: state.debts }, prefs, Date.now());
            await writeSchedule(items, prefs);
            try { await closeResolved(items); } catch (e) { console.warn('Could not tidy old reminders:', e); }
        }).catch((err) => console.warn('Could not save the reminder schedule:', err));
        return pending;
    }

    // ------------------------------------------------------------------
    // Service worker, permission and periodic sync
    // ------------------------------------------------------------------
    const supported = () => 'Notification' in window && 'serviceWorker' in navigator && 'indexedDB' in window;
    const permission = () => (('Notification' in window) ? Notification.permission : 'denied');
    const timeout = (ms) => new Promise((resolve) => setTimeout(() => resolve(null), ms));

    // The registration, waiting up to `waitMs` for its worker to become active.
    async function swRegistration(waitMs) {
        if (!('serviceWorker' in navigator)) return null;
        let reg = null;
        try { reg = await navigator.serviceWorker.getRegistration(); } catch (e) { reg = null; }
        if (reg && reg.active) return reg;
        if (!reg && !waitMs) return null;
        return Promise.race([navigator.serviceWorker.ready, timeout(waitMs || 3000)]);
    }

    function askPermission() {
        // Old Safari only supports the callback form.
        return new Promise((resolve) => {
            try {
                const r = Notification.requestPermission(resolve);
                if (r && typeof r.then === 'function') r.then(resolve, () => resolve(permission()));
            } catch (e) { resolve(permission()); }
        });
    }

    async function registerPeriodicSync() {
        const reg = await swRegistration(3000);
        if (!reg || !reg.periodicSync) return false;
        try {
            if (navigator.permissions) {
                const st = await navigator.permissions.query({ name: 'periodic-background-sync' });
                if (st.state !== 'granted') return false; // e.g. the app isn't installed
            }
            await reg.periodicSync.register(SYNC_TAG, { minInterval: SYNC_MIN_INTERVAL_MS });
            return true;
        } catch (e) {
            return false;
        }
    }
    async function unregisterPeriodicSync() {
        const reg = await swRegistration(0);
        if (!reg || !reg.periodicSync) return;
        try { await reg.periodicSync.unregister(SYNC_TAG); } catch (e) { /* not registered */ }
    }
    async function periodicSyncOn() {
        const reg = await swRegistration(0);
        if (!reg || !reg.periodicSync) return false;
        try { return (await reg.periodicSync.getTags()).includes(SYNC_TAG); } catch (e) { return false; }
    }

    // Ask the service worker to show any reminders that are due. `now` and `replyMs` are
    // for tests. Resolves to the worker's answer ({ shown, summarised, waiting, reason }),
    // or null if there is no worker or it doesn't answer within replyMs.
    async function checkNow(now, { waitMs = 0, replyMs = 10000 } = {}) {
        // A save moments ago (e.g. logging a bill, then switching away at once) must
        // reach the schedule before the worker looks at it.
        if (refreshTimer !== null) refreshNow();
        await pending;
        if (!supported() || !getPrefs().enabled || permission() !== 'granted') return null;
        const reg = await swRegistration(waitMs);
        const worker = reg && reg.active;
        if (!worker) return null;
        const channel = new MessageChannel();
        const answer = new Promise((resolve) => { channel.port1.onmessage = (e) => resolve(e.data); });
        const msg = { type: 'steady-check-reminders' };
        if (Number.isFinite(now)) msg.now = now;
        worker.postMessage(msg, [channel.port2]);
        return Promise.race([answer, timeout(replyMs)]);
    }

    // ------------------------------------------------------------------
    // Opening the right page from a notification
    // ------------------------------------------------------------------
    function openTab(tab) {
        if (typeof tab === 'string' && Object.prototype.hasOwnProperty.call(TAB_TITLES, tab)) switchToTab(tab);
    }
    function handleDeepLink() {
        const params = new URLSearchParams(location.search);
        if (!params.has('tab')) return;
        openTab(params.get('tab'));
        params.delete('tab');
        const qs = params.toString();
        try { history.replaceState(history.state, '', location.pathname + (qs ? `?${qs}` : '') + location.hash); } catch (e) { /* ignore */ }
    }
    if ('serviceWorker' in navigator) {
        navigator.serviceWorker.addEventListener('message', (e) => {
            const msg = e.data;
            if (msg && msg.type === 'steady-open-tab') openTab(msg.tab);
        });
    }

    // ------------------------------------------------------------------
    // Settings panel (Data & Backup -> Online features)
    // ------------------------------------------------------------------
    const $ = (id) => document.getElementById(id);

    function setNote(text, warning) {
        const note = $('reminders-note');
        if (!note) return;
        note.textContent = text || '';
        note.hidden = !text;
        note.classList.toggle('is-warning', Boolean(warning));
    }
    function setStatus(text, on) {
        const el = $('reminders-status');
        if (!el) return;
        el.textContent = text;
        el.classList.toggle('is-on', Boolean(on));
    }

    function renderForm() {
        if (!$('reminders-settings-form')) return;
        const p = getPrefs();
        $('reminders-enabled').checked = p.enabled && supported() && permission() === 'granted';
        $('reminders-lead').value = String(p.leadDays);
        $('reminders-hour').value = String(p.hour);
        $('reminders-amounts').checked = p.showAmounts;
    }

    let statusToken = 0;
    async function renderStatus() {
        const form = $('reminders-settings-form');
        if (!form) return;
        const token = ++statusToken;
        form.classList.toggle('is-unsupported', !supported());
        if (!supported()) {
            setStatus('Not supported');
            setNote('This browser can\'t show notifications from Steady. On an iPhone or iPad, add Steady to the Home Screen first (Share, then Add to Home Screen) and open it from there.', true);
            return;
        }
        const p = getPrefs();
        const perm = permission();
        if (perm === 'denied') {
            setStatus('Blocked');
            setNote('Notifications are blocked for Steady in this browser. To allow them, open the site settings (tap the icon beside the web address, or go to your browser\'s Settings, then Site settings, then Notifications), allow notifications for this site, then come back and turn reminders on.', true);
            return;
        }
        if (!p.enabled) { setStatus('Off'); setNote(''); return; }
        if (perm !== 'granted') {
            setStatus('Off');
            setNote('Notifications aren\'t allowed yet. Tick the box above and choose Allow when your browser asks.', true);
            return;
        }
        const background = await periodicSyncOn();
        if (token !== statusToken) return;
        if (background) {
            setStatus('Background', true);
            setNote('Steady checks for due reminders about once or twice a day, even while it is closed. Your browser picks the times, so a reminder can arrive a few hours after the time you chose. While you are looking at Steady, reminders wait until you switch away.');
        } else {
            setStatus('While Steady is open', true);
            setNote('Reminders show while Steady is open but not in front: in a background tab, or just after you switch to another app. While you are looking at Steady they wait until you switch away. To get them while it is closed, install Steady (Add to Home screen) in Chrome or on Android, then open it from your home screen.');
        }
    }

    function readForm() {
        return normalisePrefs({
            enabled: $('reminders-enabled').checked,
            leadDays: $('reminders-lead').value,
            hour: $('reminders-hour').value,
            showAmounts: $('reminders-amounts').checked
        });
    }

    // Turning reminders on must ask for permission straight from the user's click.
    async function ensurePermission() {
        if (!supported()) {
            showToast('This browser can\'t show notifications from Steady.', 'warning');
            return false;
        }
        let perm = permission();
        if (perm === 'default') perm = await askPermission();
        if (perm === 'granted') return true;
        showToast(perm === 'denied'
            ? 'Notifications are blocked for this site. Allow them in your browser\'s site settings, then try again.'
            : 'Reminders need your permission to show notifications.', 'warning');
        return false;
    }

    let saving = Promise.resolve();
    function savePrefs() {
        saving = saving.then(async () => {
            try {
                const wasEnabled = getPrefs().enabled;
                const prefs = readForm();
                online.conn.reminders = prefs;
                online.saveConn();
                await refreshNow(); // writes the schedule, or an empty one when off
                if (prefs.enabled) {
                    const background = await registerPeriodicSync();
                    showToast(background
                        ? 'Reminders are on. They show even when Steady is closed.'
                        : 'Reminders are on. They show while Steady is open on this device.', 'success');
                    checkNow();
                } else {
                    await unregisterPeriodicSync();
                    showToast(wasEnabled ? 'Reminders are off on this device' : 'Reminder settings saved', 'success');
                }
            } catch (err) {
                console.warn('Could not save reminder settings:', err);
                showToast('Could not save the reminder settings on this device.', 'danger');
            }
            await renderStatus();
        });
        return saving;
    }

    async function sendTest() {
        const btn = $('reminders-test');
        if (btn.disabled) return;
        btn.disabled = true; // finding the service worker can take a few seconds
        try { await sendTestNotification(); } finally { btn.disabled = false; }
    }
    async function sendTestNotification() {
        if (!(await ensurePermission())) { renderStatus(); return; }
        const title = 'Test reminder from Steady';
        const options = {
            body: 'Bill and loan reminders will look like this.',
            icon: 'icons/icon-192.png', tag: 'steady-test', lang: 'en', data: { tab: 'settings' }
        };
        try {
            const reg = await swRegistration(3000);
            if (reg && reg.showNotification) await reg.showNotification(title, options);
            else new Notification(title, options); // eslint-disable-line no-new
            showToast('Test notification sent. If you can\'t see it, check that your device allows notifications from this browser.', 'success');
        } catch (err) {
            console.warn('Test notification failed:', err);
            showToast('Your browser didn\'t show the notification. Check its notification settings for this site.', 'danger');
        }
        renderStatus();
    }

    function wireSettings() {
        const form = $('reminders-settings-form');
        if (!form) return;
        $('reminders-enabled').addEventListener('change', async (e) => {
            if (e.target.checked && !(await ensurePermission())) {
                e.target.checked = false;
                renderStatus();
                return;
            }
            savePrefs();
        });
        form.addEventListener('submit', async (e) => {
            e.preventDefault();
            if ($('reminders-enabled').checked && !(await ensurePermission())) $('reminders-enabled').checked = false;
            savePrefs();
        });
        $('reminders-test').addEventListener('click', sendTest);
        document.addEventListener('click', (e) => {
            const tab = e.target.closest && e.target.closest('[data-tab]');
            if (tab && tab.dataset.tab === 'settings') { renderForm(); renderStatus(); }
        });
    }

    // ------------------------------------------------------------------
    // Boot
    // ------------------------------------------------------------------
    if (!online) return;
    wireSettings();
    online.onSaved(scheduleRefresh);

    // app.js loads the saved data on DOMContentLoaded; this listener was added after
    // app.js's, so it runs once the data is in place.
    window.addEventListener('DOMContentLoaded', () => {
        handleDeepLink();
        renderForm();
        renderStatus();
        if (!getPrefs().enabled) {
            if (online.conn.reminders) refreshNow(); // keep the stored copy in line
            return;
        }
        refreshNow().then(async () => {
            // The app may have been installed since reminders were turned on.
            if (permission() === 'granted' && !(await periodicSyncOn())) await registerPeriodicSync();
            renderStatus();
            checkNow(undefined, { waitMs: 10000 });
        });
    });
    document.addEventListener('visibilitychange', () => { if (getPrefs().enabled) checkNow(); });
    setInterval(() => { if (getPrefs().enabled) checkNow(); }, CHECK_EVERY_MS);

    // Tests and debugging.
    window.steadyReminders = {
        computeSchedule, writeSchedule, readSchedule, refreshNow, checkNow, savePrefs, closeResolved,
        getPrefs, normalisePrefs, renderStatus, SYNC_TAG
    };
})();
