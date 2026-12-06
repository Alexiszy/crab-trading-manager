import js from "@eslint/js";
import globals from "globals";

const moneyRounding = [
  {
    selector: "BinaryExpression[operator='*'][right.value=100]",
    message: "Convert yuan to cents with toCents() from src/ledger.js.",
  },
  {
    selector: "BinaryExpression[operator='/'][right.value=100]",
    message: "Round yuan with roundMoney(), or sum with sumMoney(), from src/ledger.js.",
  },
];

const ledgerRules = [
  ...moneyRounding,
  {
    selector: "Literal[regex.pattern='^\\\\d{4}-\\\\d{2}-\\\\d{2}$']",
    message: "Check dates with isIsoDate() from src/ledger.js.",
  },
];

export default [
  { ignores: ["dist/"] },
  js.configs.recommended,
  {
    languageOptions: { globals: { ...globals.browser, ...globals.node } },
  },
  {
    files: ["src/**/*.js"],
    rules: { "no-restricted-syntax": ["error", ...ledgerRules] },
  },
  {
    files: ["src/ledger.js"],
    rules: { "no-restricted-syntax": ["error", ...moneyRounding] },
  },
];
