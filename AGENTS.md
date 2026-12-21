# Agent rules

Each rule is paired with the check that enforces it. When a mistake repeats, add the check first and the row second.

| Rule | Enforced by |
| --- | --- |
| Compare stock for a draft, edit, or delete only through `stockChange(before, after, spec)` in `src/ledger.js`. Never subtract quantities in `src/main.js`. | `availableStock` and the per-row stock sum are private to `src/ledger.js`, so importing them fails `npm run build` and `npm test`. Behavior is covered by the `stockChange` tests in `tests/ledger.test.js`. |
| Round, convert, or sum yuan only with `toCents`, `roundMoney`, or `sumMoney` from `src/ledger.js`. Check dates only with `isIsoDate`, and parse them only with `parseIsoDate`, from `src/ledger.js`. | `no-restricted-syntax` in `eslint.config.js` rejects `* 100`, `/ 100`, the `YYYY-MM-DD` regex, and `.split("-")` in `src/`, and its message names the helper to use. `npm test` runs it first through `pretest`. |
| Test a record's unit only with `isWeighed` or `isLegacyCount`, and set it with `JIN`, from `src/ledger.js`. Never write `"斤"` or `"只"` in `src/` outside `ledger.js` fixtures. | `no-restricted-syntax` in `eslint.config.js` rejects the unit literals outside `src/ledger.js` and unit comparisons inside it. The message names the helper. `npm test` runs it through `pretest`. |
| Change `state` in `src/main.js` only through `commitState(next)`. It saves first and keeps `next` in memory even when the browser can't store it (a ledger edit), or pass `{ keepOnFailure: false }` to leave `state` untouched (a spec edit). Replace the whole ledger only through `replaceLedger(next)`. | `no-restricted-syntax` in `eslint.config.js` rejects `saveState(...)` calls and `state = ...` assignments outside `commitState`. Failure behavior is covered by the storage-failure tests in `tests/ledger.test.js`. |
| Keep every test file running: `package.json` `"test"` stays `"node --test"`, so a new `tests/**/*.test.js` is picked up. Never name a single test file in the script. | `scripts/check-test-script.mjs` fails `pretest` (so `npm test` and CI) when the `test` script is anything else, and its message says what the script must be. |
