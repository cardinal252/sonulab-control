// Pure operations on the signal graph and its checks against a device's capabilities.
import type { BlockInstance, Capabilities, ChainGraph, GraphNode } from "./types";

export const INPUT = "in";
export const OUTPUT = "out";

export const blockNode = (block: string, fixed = false): GraphNode => ({ id: `b:${block}`, kind: "block", block, fixed });

/** A chain with the blocks in order, in series. */
export function seriesGraph(blocks: string[], fixed: Set<string> = new Set()): ChainGraph {
  const nodes: GraphNode[] = [{ id: INPUT, kind: "input" }, ...blocks.map((b) => blockNode(b, fixed.has(b))), { id: OUTPUT, kind: "output" }];
  return { nodes, edges: nodes.slice(1).map((n, i) => ({ from: nodes[i].id, to: n.id })) };
}

/**
 * Build a graph from an ordered slot list: `slots[i]` is a block id or "", and `parallel[i]` says the
 * next occupied block runs in parallel with the one in slot i. A run of parallel links is one
 * split, one single-block branch per member, and one mix.
 */
export function fromLinkedSlots(slots: string[], parallel: boolean[], fixed: Set<string> = new Set()): ChainGraph {
  const nodes: GraphNode[] = [{ id: INPUT, kind: "input" }];
  const edges: { from: string; to: string }[] = [];
  let tail: string[] = [INPUT];
  const join = (to: string) => { for (const f of tail) edges.push({ from: f, to }); tail = [to]; };
  let n = 0;
  for (let i = 0; i < slots.length; i++) {
    if (!slots[i]) continue;
    const group = [i];
    for (;;) {
      const last = group[group.length - 1];
      let j = last + 1;
      while (j < slots.length && !slots[j]) j++;
      if (j >= slots.length || !parallel[last]) break;
      group.push(j);
    }
    if (group.length === 1) {
      const node = blockNode(slots[i], fixed.has(slots[i]));
      nodes.push(node);
      join(node.id);
    } else {
      const split: GraphNode = { id: `split:${n}`, kind: "split" };
      const mix: GraphNode = { id: `mix:${n++}`, kind: "mix" };
      nodes.push(split);
      join(split.id);
      const lanes = group.map((g) => blockNode(slots[g], fixed.has(slots[g])));
      nodes.push(...lanes, mix);
      for (const lane of lanes) { edges.push({ from: split.id, to: lane.id }); edges.push({ from: lane.id, to: mix.id }); }
      tail = [mix.id];
      i = group[group.length - 1];
    }
  }
  nodes.push({ id: OUTPUT, kind: "output" });
  join(OUTPUT);
  return { nodes, edges };
}

const outs = (g: ChainGraph, id: string) => g.edges.filter((e) => e.from === id).map((e) => e.to);
const ins = (g: ChainGraph, id: string) => g.edges.filter((e) => e.to === id).map((e) => e.from);
export const outsOf = outs;
export const insOf = ins;

/** Node ids in signal order, or null when the graph has a cycle. */
export function topoOrder(g: ChainGraph): string[] | null {
  const left = new Map(g.nodes.map((n) => [n.id, ins(g, n.id).length]));
  const ready = g.nodes.filter((n) => !left.get(n.id)).map((n) => n.id);
  const order: string[] = [];
  while (ready.length) {
    const id = ready.shift()!;
    order.push(id);
    for (const to of outs(g, id)) {
      const k = (left.get(to) ?? 0) - 1;
      left.set(to, k);
      if (k === 0) ready.push(to);
    }
  }
  return order.length === g.nodes.length ? order : null;
}

/** Structural problems in a graph, independent of any device. Empty = sound. */
export function graphProblems(g: ChainGraph): string[] {
  const out: string[] = [];
  const ids = new Set<string>();
  for (const n of g.nodes) { if (ids.has(n.id)) out.push(`duplicate node ${n.id}`); ids.add(n.id); }
  for (const e of g.edges) if (!ids.has(e.from) || !ids.has(e.to)) out.push(`edge ${e.from} -> ${e.to} points at a missing node`);
  if (out.length) return out;
  const count = (k: GraphNode["kind"]) => g.nodes.filter((n) => n.kind === k).length;
  if (count("input") !== 1) out.push("needs exactly one input");
  if (count("output") !== 1) out.push("needs exactly one output");
  const seen = new Set<string>();
  for (const n of g.nodes) {
    if (n.kind === "block") {
      if (!n.block) out.push(`${n.id}: block node without a block`);
      else if (seen.has(n.block)) out.push(`${n.block} appears more than once`);
      else seen.add(n.block);
    }
    const i = ins(g, n.id).length, o = outs(g, n.id).length;
    if (n.kind === "input" && (i !== 0 || o < 1)) out.push("the input has no source and needs an output");
    if (n.kind === "output" && (o !== 0 || i < 1)) out.push("the output needs an input and has no destination");
    if (n.kind === "block" && (i !== 1 || o !== 1)) out.push(`${n.id}: a block takes one input and gives one output`);
    if (n.kind === "split" && (i !== 1 || o < 2)) out.push(`${n.id}: a split takes one input and gives two or more outputs`);
    if (n.kind === "mix" && (i < 2 || o !== 1)) out.push(`${n.id}: a mix takes two or more inputs and gives one output`);
  }
  const order = topoOrder(g);
  if (!order) { out.push("routing loops back on itself"); return out; }
  const input = g.nodes.find((n) => n.kind === "input");
  const reach = new Set<string>();
  const walk = (id: string) => { if (reach.has(id)) return; reach.add(id); outs(g, id).forEach(walk); };
  if (input) walk(input.id);
  for (const n of g.nodes) if (!reach.has(n.id)) out.push(`${n.id} is not connected to the input`);
  return out;
}

/** How deeply splits are nested (0 = none). Assumes a sound graph. */
export function nesting(g: ChainGraph): number {
  const order = topoOrder(g);
  if (!order) return 0;
  const depth = new Map<string, number>();
  let max = 0;
  for (const id of order) {
    const node = g.nodes.find((n) => n.id === id)!;
    const before = Math.max(0, ...ins(g, id).map((p) => depth.get(p) ?? 0));
    // A mix closes one level; the depth entering a mix is its inputs' depth.
    const d = node.kind === "split" ? before + 1 : node.kind === "mix" ? Math.max(0, before - 1) : before;
    depth.set(id, d);
    max = Math.max(max, d);
  }
  return max;
}

export const blocksIn = (g: ChainGraph): string[] => g.nodes.flatMap((n) => (n.kind === "block" && n.block ? [n.block] : []));

/**
 * Whether the graph can be shown or stored by a `linked-slots` device: every split has branches of
 * exactly one block and nothing nests. Mirrors what `fromLinkedSlots` produces.
 */
export function isLinkable(g: ChainGraph): boolean {
  for (const n of g.nodes) {
    if (n.kind !== "split") continue;
    for (const lane of outs(g, n.id)) {
      const node = g.nodes.find((x) => x.id === lane)!;
      if (node.kind !== "block") return false;
    }
  }
  return nesting(g) <= 1;
}

/** Why a graph does not fit a device, in plain words. Empty = it fits. */
export function fitProblems(g: ChainGraph, blocks: BlockInstance[], caps: Capabilities): string[] {
  const out = graphProblems(g);
  if (out.length) return out;
  const c = caps.chain;
  const used = blocksIn(g);
  if (c.maxBlocks !== null && used.length > c.maxBlocks) out.push(`at most ${c.maxBlocks} blocks fit (${used.length} used)`);
  if (c.maxSlots !== null && used.length > c.maxSlots) out.push(`at most ${c.maxSlots} slots (${used.length} used)`);
  if (c.topology === "linked-slots" && !isLinkable(g)) out.push("this device only runs single blocks in parallel, with no nesting");
  const depth = nesting(g);
  if (c.maxNesting !== null && depth > c.maxNesting) out.push(`splits nest ${depth} deep; the limit is ${c.maxNesting}`);
  const known = new Set(blocks.map((b) => b.id));
  for (const b of used) if (!known.has(b)) out.push(`${b} is not a block this device has`);
  return out;
}
