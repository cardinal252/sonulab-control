// "Unit report": what the app sees of the connected StompStation (PRO, Core, Original ...), as one text file a
// person can send to the developer. Pure text building, no I/O. It is built from the tree the app already holds, so
// it asks the unit nothing. Anything private is removed HERE, before the text exists anywhere: the licence key, the
// password, the Wi-Fi network and its password, the device id, the alias, and the user's own preset names.
// Never loosen this without a test: the file is meant to be sent to someone else.
import type { Node, Tree } from "./model";
import { footswitchCount } from "./model";

export const REDACTED = "(removed)";

/** Paths (lower case, after `root\`) whose value is never written, whatever it holds. */
const SECRET_LEAF = /^(key|pwd|password|pass|passwd|token|secret|ssid|alias|_id|id)$/;
const SECRET_PART = /(wifi|password|passwd|secret|token|licen[sc]e_?key|apikey|api_key)/;

/** `_license` is a short product code (`sspro`); anything that does not look like one is treated as a key. */
const PRODUCT_CODE = /^[a-z]{2,8}\d{0,4}$/i;

/** Wi-Fi state ("DISCONNECTED") is useful and not private; the other nodes under `wifi` are not. */
function isSecretPath(path: string): boolean {
  const p = path.toLowerCase();
  const leaf = p.slice(p.lastIndexOf("\\") + 1);
  if (p === "root\\sys\\wifi\\state") return false;
  if (p === "root\\sys\\_license") return false; // checked by value below
  if (SECRET_LEAF.test(leaf)) return true;
  return SECRET_PART.test(p);
}

/** Nodes that hold the user's own preset names (not the vendor's effect and model lists). */
const PRESET_NAME_PATHS = new Set(["root\\presets", "root\\app\\preset"]);

/** The value to write for a node: removed, replaced, or as read. */
export function safeValue(node: Pick<Node, "path" | "value">): unknown {
  const p = node.path.toLowerCase();
  if (p === "root\\sys\\_license") {
    return typeof node.value === "string" && PRODUCT_CODE.test(node.value) ? node.value : REDACTED;
  }
  if (isSecretPath(node.path)) {
    // keep whether anything was set, never what: "" stays "" so "no password" is still visible
    return node.value === "" || node.value == null ? "" : REDACTED;
  }
  if (PRESET_NAME_PATHS.has(p)) {
    if (Array.isArray(node.value)) return node.value.map((_, i) => `preset ${i + 1}`);
    return node.value === "" ? "" : "(preset name removed)";
  }
  return node.value;
}

/** One line in the same `path:{json}` form as the fixtures under `tests/fixtures`, with the value made safe. */
export function nodeLine(node: Node): string {
  const meta: Record<string, unknown> = { ...node.meta };
  if ("value" in meta || node.value !== undefined) meta.value = safeValue({ path: node.path, value: node.value });
  // metadata can carry a default that equals a secret (`def`), and a reference to a secret node is not private
  if (isSecretPath(node.path) && "def" in meta && meta.def !== "") meta.def = REDACTED;
  return `${node.path}:${JSON.stringify(meta)}`;
}

export interface ReportInput {
  tree: Tree;
  /** `usb`, `ble`, `wifi`, `sim` (what the connection was over). */
  source: string | null;
  appVersion?: string;
  /** Free text such as the browser or OS string; contains nothing about the unit. */
  platform?: string;
  /** What the user typed: "what unit is it, what is wrong". Optional. */
  note?: string;
  /** From the start screen: what the unit said for `info`, steps that failed, and paths of lines that could not be read. */
  info?: { name: string; version: string };
  problems?: string[];
  skipped?: string[];
  now?: Date;
}

/** Names of nodes the app relies on, so a missing one shows up at a glance in the report. */
const EXPECTED = [
  "root\\sys\\_name", "root\\sys\\_ver", "root\\sys\\_arch", "root\\app\\router", "root\\app\\preset", "root\\presets",
  "root\\cpst", "root\\settings\\tuner\\on_off", "root\\settings\\misc\\midi_a", "root\\settings\\misc\\headp",
  "root\\settings\\misc\\fsw_mode", "root\\settings\\misc\\out_mode", "root\\settings\\misc\\encoder",
];

export function buildUnitReport(inp: ReportInput): string {
  const { tree } = inp;
  const nodes = [...tree.nodes.values()];
  const sys = (n: string) => String(tree.get(`root\\sys\\${n}`)?.value ?? "");
  const unitName = sys("_name") || inp.info?.name || "";
  const firmware = sys("_ver") || inp.info?.version || "";
  const lines: string[] = [];
  lines.push("StompStation unit report");
  lines.push("Made by StompStation Control. Private values were removed before this file was made (see the end).");
  lines.push("");
  lines.push(`app: ${inp.appVersion || "unknown"}${inp.platform ? ` (${inp.platform})` : ""}`);
  lines.push(`made: ${(inp.now ?? new Date()).toISOString()}`);
  lines.push(`connected over: ${inp.source ?? "unknown"}`);
  lines.push(`unit name: ${unitName || "(not reported)"}`);
  lines.push(`firmware: ${firmware || "(not reported)"}`);
  lines.push(`hardware: ${sys("_arch") || "(not reported)"}`);
  lines.push(`licence code: ${String(safeValue({ path: "root\\sys\\_license", value: sys("_license") })) || "(not reported)"}`);
  lines.push(`nodes: ${nodes.length}`);
  lines.push(`the app treats it as: ${footswitchCount(tree)} footswitch${footswitchCount(tree) === 1 ? "" : "es"}`);
  const missing = EXPECTED.filter((p) => !tree.get(p));
  lines.push(`nodes the app looks for that this unit does not have: ${missing.length ? missing.map((p) => p.replace(/^root\\/, "")).join(", ") : "none"}`);
  const problems = inp.problems ?? [];
  if (problems.length) {
    lines.push("");
    lines.push("what went wrong while reading the unit:");
    for (const p of problems) lines.push(`- ${p}`);
  }
  const skipped = inp.skipped ?? [];
  if (skipped.length) {
    lines.push(`lines the unit sent that could not be read (paths only): ${skipped.filter((p) => !isSecretPath(p)).slice(0, 200).join(", ")}${skipped.length > 200 ? " ..." : ""}`);
  }
  const note = (inp.note ?? "").trim();
  if (note) {
    lines.push("");
    lines.push("note from the user:");
    lines.push(note.slice(0, 2000));
  }
  lines.push("");
  lines.push("--- tree (one node per line: path, then its description and value) ---");
  for (const n of nodes) lines.push(nodeLine(n));
  lines.push("--- end of tree ---");
  lines.push("");
  lines.push("Removed from this file: licence key, password, device id, alias, Wi-Fi network name and password,");
  lines.push("and the names of your own presets. Nothing else was changed. The report was made from what the app");
  lines.push("had already read; it sent nothing to the unit and nothing to the internet.");
  return lines.join("\n") + "\n";
}

/** A file name that says which unit it came from, with no id in it. */
export function reportFileName(tree: Tree, info?: { name: string; version: string }): string {
  const name = String(tree.get("root\\sys\\_name")?.value ?? "") || info?.name || "unit";
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "unit";
  const ver = String(tree.get("root\\sys\\_ver")?.value ?? "" ) || (info?.version ?? "").replace(/[^0-9a-z.]+/gi, "");
  return `${slug}${ver ? `-${ver}` : ""}-report.txt`;
}
