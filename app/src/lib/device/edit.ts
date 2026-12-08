// Chain edits in neutral terms: blocks are named by id, places by "after block X", nothing by slot
// number. `applyEdit` is the general implementation for graph devices and the check every backend's
// result is held to (it refuses edits whose result the device's capabilities do not allow).
// Devices with their own geometry (the pedal's slots) translate the same edits themselves.
import { INPUT, blockNode, fitProblems, outsOf, insOf } from "./graph";
import type { ChainGraph, DeviceModel, GraphNode } from "./types";

export type ChainEdit =
  /** Take a block out of the chain. */
  | { op: "remove"; block: string }
  /** Put an unused block in series right after `after` (a block id, or null for the start). */
  | { op: "insert"; block: string; after: string | null }
  /** Take a placed block out and put it in series right after `after`. */
  | { op: "move"; block: string; after: string | null }
  /** Take a placed block out and run it beside `beside`: a new branch of that block's split, or a new split around it. */
  | { op: "parallel"; block: string; beside: string }
  /** Take a block that is alone in a parallel branch out of the split and put it in series where the split ends. */
  | { op: "series"; block: string };

const fail = (msg: string): never => { throw new Error(msg); };
const clone = (g: ChainGraph): ChainGraph => structuredClone(g);
const nodeOf = (g: ChainGraph, id: string): GraphNode => g.nodes.find((n) => n.id === id) ?? fail(`no such place: ${id}`);
const idOf = (block: string) => `b:${block}`;
const placed = (g: ChainGraph, block: string): GraphNode => g.nodes.find((n) => n.block === block) ?? fail(`${block} is not in the chain`);

let serial = 0;
const fresh = (kind: "split" | "mix") => `${kind}:e${++serial}`;

/** Put `node` on the edge from -> to. */
function subdivide(g: ChainGraph, from: string, to: string, node: GraphNode): void {
  const i = g.edges.findIndex((e) => e.from === from && e.to === to);
  if (i < 0) fail("that place is not on the signal path");
  g.edges.splice(i, 1, { from, to: node.id }, { from: node.id, to });
  g.nodes.push(node);
}

/** A split with one branch left, or a mix with one input, is just a wire. */
function normalize(g: ChainGraph): void {
  for (let again = true; again;) {
    again = false;
    for (const n of g.nodes) {
      const o = outsOf(g, n.id), i = insOf(g, n.id);
      if ((n.kind === "split" && o.length === 1) || (n.kind === "mix" && i.length === 1)) {
        const pred = i[0], succ = o[0];
        g.edges = g.edges.filter((e) => e.from !== n.id && e.to !== n.id);
        g.nodes = g.nodes.filter((x) => x.id !== n.id);
        g.edges.push({ from: pred, to: succ });
        again = true;
        break;
      }
    }
  }
}

function takeOut(g: ChainGraph, block: string): GraphNode {
  const n = placed(g, block);
  if (n.fixed) fail("that block is locked in place");
  const p = insOf(g, n.id)[0], s = outsOf(g, n.id)[0];
  g.edges = g.edges.filter((e) => e.from !== n.id && e.to !== n.id);
  g.nodes = g.nodes.filter((x) => x.id !== n.id);
  // The only block of a branch: the branch goes with it, not an empty wire beside the split.
  const bare = nodeOf(g, p).kind === "split" && nodeOf(g, s).kind === "mix";
  if (!bare) g.edges.push({ from: p, to: s });
  return n;
}

function after(g: ChainGraph, ref: string | null): string {
  const id = ref === null ? INPUT : idOf(ref);
  const n = nodeOf(g, id);
  if (outsOf(g, id).length !== 1 || n.kind === "split") fail("nothing can go straight after a split: pick a block on a branch");
  return id;
}

export function editGraph(g0: ChainGraph, edit: ChainEdit): ChainGraph {
  const g = clone(g0);
  switch (edit.op) {
    case "remove":
      takeOut(g, edit.block);
      break;
    case "insert": {
      if (g.nodes.some((n) => n.block === edit.block)) fail(`${edit.block} is already in the chain`);
      const at = after(g, edit.after);
      subdivide(g, at, outsOf(g, at)[0], blockNode(edit.block));
      break;
    }
    case "move": {
      if (edit.after === edit.block) fail("pick a different place");
      const n = takeOut(g, edit.block);
      const at = after(g, edit.after);
      subdivide(g, at, outsOf(g, at)[0], { ...n });
      break;
    }
    case "parallel": {
      if (edit.beside === edit.block) fail("pick a different block");
      const w = placed(g, edit.beside).id;
      const node = takeOut(g, edit.block);
      normalize(g);
      const p = insOf(g, w)[0], s = outsOf(g, w)[0];
      if (nodeOf(g, p).kind === "split" && nodeOf(g, s).kind === "mix") {
        g.nodes.push(node);
        g.edges.push({ from: p, to: node.id }, { from: node.id, to: s });
      } else {
        const split: GraphNode = { id: fresh("split"), kind: "split" }, mix: GraphNode = { id: fresh("mix"), kind: "mix" };
        g.edges = g.edges.filter((e) => !(e.from === p && e.to === w) && !(e.from === w && e.to === s));
        g.nodes.push(split, node, mix);
        g.edges.push({ from: p, to: split.id }, { from: split.id, to: w }, { from: w, to: mix.id }, { from: split.id, to: node.id }, { from: node.id, to: mix.id }, { from: mix.id, to: s });
      }
      break;
    }
    case "series": {
      const n = placed(g, edit.block);
      const p = insOf(g, n.id)[0], s = outsOf(g, n.id)[0];
      if (nodeOf(g, p).kind !== "split" || nodeOf(g, s).kind !== "mix") fail("that block is not alone in a parallel branch");
      if (n.fixed) fail("that block is locked in place");
      const mix = s, out = outsOf(g, mix)[0];
      g.edges = g.edges.filter((e) => e.from !== n.id && e.to !== n.id);
      g.nodes = g.nodes.filter((x) => x.id !== n.id);
      subdivide(g, mix, out, { ...n });
      break;
    }
  }
  normalize(g);
  return g;
}

/** The result of an edit on a device's model, or an error saying why the device cannot do it. */
export function applyEdit(m: DeviceModel, edit: ChainEdit): ChainGraph {
  if (edit.op === "insert" || edit.op === "move" || edit.op === "parallel") {
    if (!m.blocks.some((b) => b.id === edit.block)) fail(`${edit.block} is not a block this device has`);
  }
  const next = editGraph(m.chain, edit);
  const problems = fitProblems(next, m.blocks, m.capabilities);
  if (problems.length) fail(problems.join("; "));
  return next;
}

/** The routing as text, branches sorted: "gate>(a|b>c)>amp". Equal text means equal routing. */
export function routingText(g: ChainGraph): string {
  type Walk = { text: string; stop: string | null };
  const walk = (id: string): Walk => {
    const parts: string[] = [];
    for (let cur: string | null = id; cur;) {
      const n = nodeOf(g, cur);
      if (n.kind === "mix" || n.kind === "output") return { text: parts.join(">"), stop: cur };
      if (n.kind === "block") parts.push(n.block!);
      if (n.kind === "split") {
        const branches: Walk[] = outsOf(g, cur).map(walk);
        parts.push(`(${branches.map((b) => b.text).sort().join("|")})`);
        const mix: string | null = branches[0].stop;
        cur = mix && nodeOf(g, mix).kind === "mix" ? outsOf(g, mix)[0] : null;
        continue;
      }
      cur = outsOf(g, cur)[0] ?? null;
    }
    return { text: parts.join(">"), stop: null };
  };
  return walk(outsOf(g, INPUT)[0]).text;
}
