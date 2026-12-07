// The pedal adapter: reads the device's node tree and produces the neutral model. This is the only
// place that knows the pedal's paths and tokens (via chain.ts, blocks.ts and model.ts for now).
import { blockCategory, blockName } from "../blocks";
import { PARALLEL_LINK, SLOTS, parseChain } from "../chain";
import { blockParams, type Node, type ParamGroup, type Tree } from "../model";
import { fromLinkedSlots, seriesGraph } from "./graph";
import type { BlockInstance, BlockType, Capabilities, DeviceModel, ParamDescriptor } from "./types";

/** What the pedal can do. Limits here are the pedal's, not the app's. */
export const PEDAL_CAPABILITIES: Capabilities = {
  chain: { topology: "linked-slots", maxSlots: SLOTS, maxBlocks: SLOTS, maxNesting: 1, branchControls: false },
  // IR upload only; model select is simulator-only until confirmed (docs/write-policy.md).
  assets: { upload: ["ir"], select: [], remove: [] },
  presets: { save: true, saveAs: true, reorder: true, remove: true, rename: false, scenes: false },
  controllers: { slots: 6 },
  maxBatchWrites: 16,
  meters: { tuner: true, cpu: false, latency: false },
  audioIO: false,
};

function describe(node: Node, rel: string): ParamDescriptor | null {
  const m = node.meta;
  const base = { id: rel, label: node.desc || node.name, value: node.value, readonly: node.name.startsWith("_") };
  if (node.type === "float") {
    return { ...base, kind: "float", min: m.min ?? 0, max: m.max ?? 1, unit: m.unit || undefined, default: m.def };
  }
  if (node.type === "enum") {
    const options: string[] = Array.isArray(m.options) ? m.options : [];
    const toggle = options.length === 2 && options.includes("ON") && options.includes("OFF");
    return { ...base, kind: toggle ? "toggle" : "enum", options, default: m.def };
  }
  if (node.type === "plist") return { ...base, kind: "asset", options: [] };
  return null;
}

function flatten(g: ParamGroup, prefix: string, path: string, out: ParamDescriptor[]): void {
  for (const n of g.params) {
    const rel = n.path.slice(path.length + 1);
    const d = describe(n, rel);
    if (d) out.push(d);
  }
  for (const sub of g.groups) flatten(sub, prefix, path, out);
}

export function pedalModel(tree: Tree, source: "usb" | "ble" | "wifi" | "sim", name: string, version: string): DeviceModel {
  const blocks: BlockInstance[] = [];
  for (const n of tree.nodes.values()) {
    if (n.itemType !== "block" || !n.path.startsWith("root\\app\\")) continue;
    const params: ParamDescriptor[] = [];
    flatten(blockParams(tree, n.path), "", n.path, params);
    const on = tree.get(`${n.path}\\on_off`)?.value;
    blocks.push({ id: n.path, type: n.desc, label: blockName(tree, n.path), bypassed: on === "OFF" ? true : on === "ON" ? false : null, params });
  }
  const types = new Map<string, BlockType>();
  for (const b of blocks) {
    const t = types.get(b.type);
    if (t) t.maxInstances = (t.maxInstances ?? 0) + 1;
    else types.set(b.type, { id: b.type, label: b.type, category: blockCategory(b.id), maxInstances: 1 });
  }
  const chain = parseChain(tree);
  const graph = chain
    ? fromLinkedSlots(chain.slots, chain.slots.map((_, i) => chain.links[i] === PARALLEL_LINK), new Set(chain.slots.filter((_, i) => chain.fixed[i])))
    : seriesGraph([]);
  return {
    kind: source === "sim" ? "sim" : "pedal",
    name, version,
    capabilities: PEDAL_CAPABILITIES,
    blockTypes: [...types.values()],
    blocks,
    chain: graph,
  };
}
