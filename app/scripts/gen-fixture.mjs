// Converts the sanitised capture into public/tree.json so the UI runs in a plain browser
// (and in tests) without a pedal. Mirrors the device's quirk of empty `"value":,`.
import { readFileSync, writeFileSync } from "node:fs";
const src = new URL("../../tests/fixtures/pro_tree.txt", import.meta.url);
const nodes = readFileSync(src, "utf8")
  .split("\r\n")
  .filter(Boolean)
  .map((line) => {
    const i = line.indexOf(":");
    const json = line.slice(i + 1).replace('"value":,', '"value":null,');
    return { path: line.slice(0, i), meta: JSON.parse(json) };
  });
// Demo-only additions (the real capture has no populated controller link): preset controller 2 is
// assigned to the drive level, so Live mode can show a resolved assignment. The Rust simulator
// fixture is left exactly as captured.
const demo = { "root\\app\\output\\pst\\ctl2\\lnk1": "root\\app\\drive\\lvl" };
// Demo values for the Global EQ (its nodes are in the capture fixture at their defaults, read from a real
// pedal): switched on with a visible curve, so the browser demo has something to draw.
const G = "root\\app\\output\\global_eq";
Object.assign(demo, {
  [`${G}\\on_off`]: "ON", [`${G}\\eq_par\\type_0`]: "LPS",
  ...Object.fromEntries([6, 3, 1.5, -2].map((v, k) => [`${G}\\eq_par\\band_${k}`, v])),
});
for (const n of nodes) if (n.path in demo) n.meta.value = demo[n.path];
writeFileSync(new URL("../public/tree.json", import.meta.url), JSON.stringify({ name: "StompStation PRO", version: "2.2.4", nodes }));
console.log(`tree.json: ${nodes.length} nodes`);
