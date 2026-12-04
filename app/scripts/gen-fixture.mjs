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
writeFileSync(new URL("../public/tree.json", import.meta.url), JSON.stringify({ name: "StompStation PRO", version: "2.2.4", nodes }));
console.log(`tree.json: ${nodes.length} nodes`);
