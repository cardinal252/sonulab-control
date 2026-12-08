// The pedal adapter: reads the device's node tree and produces the neutral model. This is the only
// place that knows the pedal's paths and tokens (via chain.ts, blocks.ts and model.ts for now).
import { blockCategory, blockName } from "../blocks";
import { PARALLEL_LINK, SLOTS, chainItems, inParallel, insertedAt, leftParallel, parallelLane, parseChain, removed, type Chain } from "../chain";
import { blockParams, type Node, type ParamGroup, type Tree } from "../model";
import { fromLinkedSlots, seriesGraph } from "./graph";
import type { ChainEdit } from "./edit";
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
  const graph = chain ? chainToGraph(chain) : seriesGraph([]);
  return {
    kind: source === "sim" ? "sim" : "pedal",
    name, version,
    capabilities: PEDAL_CAPABILITIES,
    blockTypes: [...types.values()],
    blocks,
    chain: graph,
  };
}

/** The pedal's slots and links as a routing graph. */
export const chainToGraph = (c: Chain) =>
  fromLinkedSlots(c.slots, c.slots.map((_, i) => c.links[i] === PARALLEL_LINK), new Set(c.slots.filter((_, i) => c.fixed[i])));

/**
 * A neutral edit as the pedal does it: slots shift, locked slots stay, parallel is always single-block lanes.
 * Returns the new chain (or the same one when nothing changes); throws with the reason otherwise.
 */
export function pedalEdit(tree: Tree, c: Chain, edit: ChainEdit): Chain {
  const slotOf = (block: string): number => {
    const i = c.slots.indexOf(block);
    if (i < 0) throw new Error(`${block} is not in the chain`);
    return i;
  };
  const wireAfter = (after: string | null) => (after === null ? 0 : slotOf(after) + 1);
  switch (edit.op) {
    case "remove": return removed(c, slotOf(edit.block));
    case "insert": return insertedAt(c, wireAfter(edit.after), edit.block, tree);
    case "move": {
      const from = slotOf(edit.block), wire = wireAfter(edit.after);
      if (wire === from || wire === from + 1) return inParallel(c, from) ? leftParallel(c, from) : c;
      return insertedAt(removed(c, from), wire, edit.block, tree);
    }
    case "parallel": {
      const group = chainItems(c).find((it) => it.slots.includes(slotOf(edit.beside)))!;
      return parallelLane(c, slotOf(edit.block), group.slots[group.slots.length - 1], tree);
    }
    case "series": return leftParallel(c, slotOf(edit.block));
  }
}
