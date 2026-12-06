# Agent rules

Each rule is paired with the check that enforces it. When a mistake repeats, add the check first and the row second.

| Rule | Enforced by |
| --- | --- |
| Compare stock for a draft, edit, or delete only through `stockChange(before, after, spec)` in `src/ledger.js`. Never subtract quantities in `src/main.js`. | `availableStock` and the per-row stock sum are private to `src/ledger.js`, so importing them fails `npm run build` and `npm test`. Behavior is covered by the `stockChange` tests in `tests/ledger.test.js`. |
