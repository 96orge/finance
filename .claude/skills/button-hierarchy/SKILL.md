---
name: button-hierarchy
description: "Button hierarchy and primary-action rules for this finance app. Use when designing, building, or reviewing any screen, form, or modal that has buttons or actions — deciding which action is primary, picking a button variant, laying out a confirmation flow, or adding a money-movement screen (transfer, payment, transaction entry)."
---

# Button Hierarchy & Primary Action Rules

This app's button and action design follows 5 rules, enforced through the button
variants already defined in the "Buttons System" block of `style.css`. Don't
hand-roll one-off button styles per screen — extend that block if a new variant is
genuinely needed.

## When to apply

Any time you're adding or reviewing a screen, modal, or form in `index.html` /
`app.js` / `style.css` that includes a button, action row, or multi-step flow
(especially anything that moves or edits money — transactions, transfers, budgets,
debts, goals).

## The 5 rules

1. **Every screen has one obvious primary action.** If a screen seems to need two
   equally important actions, one of them isn't actually primary — demote it.
2. **The primary button looks more important than everything around it.** Solid
   fill, clear visual weight. Never let a secondary or link action compete with it.
3. **Hide advanced options until the user actually needs them.** Rare or advanced
   actions go behind a "More" affordance, not inline on the main screen.
4. **Never place several equally weighted buttons side by side.** If two buttons
   sit next to each other, they must look visually different (e.g. one filled, one
   outlined) — never two filled buttons, never two outlined buttons.
5. **If an option isn't relevant, don't show it.** Don't disable-and-show as the
   default for irrelevant options — omit them. Disabling is for options that
   *could* apply once a condition is met (see the form-validity rule below), not
   for options that don't apply at all.

## Button hierarchy → existing classes in this repo

| Role | Rule | Class(es) to use |
|---|---|---|
| **Primary** | Solid brand fill, full width, one per screen, placed at the bottom (thumb rest on mobile) | `.btn.btn-primary` + `.btn-full` |
| **Secondary** | Outlined/tonal, visibly quieter than primary | `.btn.btn-outline` |
| **Link** | Plain text — "Cancel", "Skip", "Learn more" | `.btn-text` |
| **Destructive** | Red, kept apart from the primary action, always confirmed in a dialog | `.btn-danger`; confirm with `await confirmDialog({ message, confirmLabel })` in `app.js`, never native `confirm()`/`alert()` |
| **Icon-only / close** | Quiet, circular, for dismiss affordances | `.btn-close-modal` |
| **Row-level actions** | Small inline edit/delete on cards/lists | `.btn-action`, `.btn-card-action` (pair with `-delete`/`-edit` modifiers) |
| **More options** | Rare/advanced actions tucked away | `.more-menu-list` / `.more-menu-btn` (mobile "More" menu) |

Two buttons on the same row must come from **different** rows of this table
(e.g. primary + text, or outline + text) — never two from the same row.

**Modal footers:** inside `.modal-actions`, put the dismiss button first as
`btn btn-text` ("Cancel", "Close", "Not now") and the primary second. On phones the
footer stacks itself: the primary goes full width, pinned to the bottom of the
sheet while the form scrolls, with the Cancel link and any disabled-reason hint
above it.

## Finance-specific extras

- **Confirm every money movement with a summary screen** (amount, recipient/category, fee if any) before the final confirming button. Use `enterMoneyReview(form, rows)` / `exitMoneyReview(form)` in `app.js`: the submit handler validates, shows the summary on the first click (`if (!form.classList.contains('reviewing')) { enterMoneyReview(...); return; }`), and saves on the second. Call `exitMoneyReview` when the modal opens. The button reads "Review …" and carries its final label in `data-confirm-label`. Mark the amount row `emphasis: true`; only add a fee row when there is a fee.
- **Disable the primary button until the form is valid, and say why inline.** Automatic for every modal form: `initFormValidityGuards()` disables its submit button while any field fails native validation and shows the browser's message above the buttons. Mark inputs `required`/`min` so it can see them; cross-field rules (e.g. "two different accounts") still belong in the submit handler.
- **Make amounts the largest text on screen, with consistent currency formatting.** Format with `formatNaira()` or `formatMoney(amount, ccy)`, never ad hoc `toLocaleString()`. In list rows, size the amount `--text-md`/700 so it beats the row's title, and let it wrap below a long title on phones instead of squeezing it (see `.income-source-title`'s `flex: 1 1 10rem`).
- **Show clear success, pending, and failed states after every transaction.** Use `showToast(message, type)`: `success`, `warning`, or `danger` (the failed state). Everything is local and synchronous today, so there is no `pending` variant yet — add one to the toast system when an action actually becomes asynchronous, rather than building a separate notification mechanism.

## Tip

Treat `.btn`, `.btn-primary`, `.btn-outline`, `.btn-danger`, `.btn-text` as the
only button variants in this app. If a screen seems to need a new look, check
whether it's actually a misuse of hierarchy (rule 4) before adding CSS.
