// Drift check: every hex colour used by the design boards must be a design token
// (or an alpha variant of one, or a listed exception). Fails on anything else.
import { readFileSync, readdirSync } from "node:fs";
const dir = new URL("./", import.meta.url);
const t = JSON.parse(readFileSync(new URL("tokens.json", dir), "utf8"));
const norm = (h) => h.toUpperCase();
const known = new Set([...Object.values(t.color), ...Object.values(t.colorLight || {}), ...Object.values(t.category || {}), ...Object.values(t.amp || {}), ...t.exceptions].map(norm));
const bad = [];
for (const f of readdirSync(dir).filter((n) => n.endsWith(".dc.html"))) {
  const src = readFileSync(new URL(f, dir), "utf8");
  for (const m of src.matchAll(/#[0-9a-fA-F]{3,8}\b/g)) {
    let h = norm(m[0]);
    if (h.length === 4) h = "#" + [...h.slice(1)].map((c) => c + c).join("");
    if (h.length === 9) h = h.slice(0, 7); // strip alpha
    if (h.length === 5) continue; // 4-digit with alpha, ambiguous: ignore
    if (!known.has(h)) bad.push(`${f}: ${m[0]}`);
  }
}
const uniq = [...new Set(bad)];
if (uniq.length) {
  console.error("Colours not in design/tokens.json:\n  " + uniq.join("\n  "));
  process.exit(1);
}
console.log("design colours match tokens.json");
