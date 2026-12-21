import { readFileSync } from "node:fs";

const { scripts } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
if (scripts.test !== "node --test") {
  console.error(`package.json "test" must be "node --test" so every tests/**/*.test.js runs; it is "${scripts.test}".`);
  process.exit(1);
}
