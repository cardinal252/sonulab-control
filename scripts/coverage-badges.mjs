// Writes shields.io "endpoint" JSON files for the README coverage badges.
//   node scripts/coverage-badges.mjs <out-dir>
// Inputs (produced by CI): app/coverage/coverage-summary.json (vitest) and target/llvm-cov/summary.json (cargo llvm-cov).
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";

const out = process.argv[2] ?? "badges";
mkdirSync(out, { recursive: true });
const colour = (p) => (p >= 90 ? "brightgreen" : p >= 80 ? "green" : p >= 70 ? "yellowgreen" : p >= 60 ? "yellow" : "red");
const badge = (file, label, pct) =>
  writeFileSync(`${out}/${file}`, JSON.stringify({ schemaVersion: 1, label, message: `${pct.toFixed(1)}%`, color: colour(pct) }) + "\n");

if (existsSync("app/coverage/coverage-summary.json")) {
  const t = JSON.parse(readFileSync("app/coverage/coverage-summary.json", "utf8")).total;
  badge("ui-lines.json", "UI line coverage", t.lines.pct);
  badge("ui-branches.json", "UI branch coverage", t.branches.pct);
}
if (existsSync("target/llvm-cov/summary.json")) {
  const t = JSON.parse(readFileSync("target/llvm-cov/summary.json", "utf8")).data[0].totals;
  badge("rust-lines.json", "Rust line coverage", t.lines.percent);
}
