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

const unitMessage = "Test a record's unit with isWeighed() or isLegacyCount(), and set it with JIN, from src/ledger.js.";
const unitComparison = ["斤", "只"].map((unit) => ({
  selector: `BinaryExpression > Literal[value='${unit}']`,
  message: unitMessage,
}));
const unitLiteral = ["斤", "只"].map((unit) => ({
  selector: `Literal[value='${unit}']`,
  message: unitMessage,
}));

const dateSplit = {
  selector: "CallExpression[callee.property.name='split'][arguments.0.value='-']",
  message: "Parse YYYY-MM-DD dates with parseIsoDate() from src/ledger.js.",
};

const outsideLedgerRules = [
  dateSplit,
  ...moneyRounding,
  ...unitLiteral,
  {
    selector: "Literal[regex.pattern='^\\\\d{4}-\\\\d{2}-\\\\d{2}$']",
    message: "Check dates with isIsoDate() from src/ledger.js.",
  },
];

const stateWriters = [
  {
    selector: "Program > :not(FunctionDeclaration) :matches(CallExpression[callee.name='saveState'], AssignmentExpression[left.name='state'])",
    message: "Persist and swap state only through commitState() in src/main.js.",
  },
  {
    selector: ":not(FunctionDeclaration[id.name='commitState']) > BlockStatement CallExpression[callee.name='saveState']",
    message: "Persist and swap state only through commitState() in src/main.js.",
  },
  {
    selector: ":not(FunctionDeclaration[id.name='commitState']) > BlockStatement AssignmentExpression[left.name='state']",
    message: "Persist and swap state only through commitState() in src/main.js.",
  },
];

const displayParsing = {
  selector: "ImportSpecifier[imported.name=/^(parseIsoDate|isIsoDate)$/]",
  message: "Format dates with formatDate(), formatMonth(), or formatMonthDay() from src/format.js instead of parsing them here.",
};

const jsxUses = {
  create(context) {
    return {
      JSXOpeningElement(node) {
        let name = node.name;
        while (name.type === "JSXMemberExpression") name = name.object;
        if (name !== node.name || /^[A-Z_$]/.test(name.name)) {
          context.sourceCode.markVariableAsUsed(name.name, node);
        }
      },
    };
  },
};

export default [
  { ignores: ["dist/", "release/"] },
  js.configs.recommended,
  {
    languageOptions: { globals: { ...globals.browser, ...globals.node } },
  },
  {
    files: ["**/*.jsx"],
    languageOptions: { parserOptions: { ecmaFeatures: { jsx: true } } },
    plugins: { local: { rules: { "jsx-uses-vars": jsxUses } } },
    rules: { "local/jsx-uses-vars": "error" },
  },
  {
    files: ["src/**/*.{js,jsx}"],
    rules: { "no-restricted-syntax": ["error", ...outsideLedgerRules, ...stateWriters] },
  },
  {
    files: ["src/**/*.jsx", "src/view.js", "src/components/**/*.js"],
    rules: { "no-restricted-syntax": ["error", ...outsideLedgerRules, ...stateWriters, displayParsing] },
  },
  {
    files: ["src/ledger.js"],
    rules: { "no-restricted-syntax": ["error", ...moneyRounding, ...unitComparison] },
  },
];
