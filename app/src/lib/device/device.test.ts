import { describe, expect, it } from "vitest";
import fx from "../../../public/tree.json";
import { Tree } from "../model";
import { FakeBackend, GRAPH_CAPABILITIES, MINIMAL_CAPABILITIES } from "./fake";
import { INPUT, OUTPUT, blocksIn, fitProblems, fromLinkedSlots, graphProblems, isLinkable, nesting, seriesGraph, topoOrder } from "./graph";
import { applyEdit, editGraph, routingText, type ChainEdit } from "./edit";
import { PEDAL_CAPABILITIES, chainToGraph, pedalEdit, pedalModel } from "./pedal";
import { parseChain } from "../chain";
import type { ChainGraph, DeviceModel } from "./types";

const pedal = () => pedalModel(new Tree(structuredClone(fx.nodes) as any), "sim", "StompStation PRO", "1");

/** Invariants every backend's model must hold, whatever the device. */
function conforms(m: DeviceModel) {
  expect(graphProblems(m.chain)).toEqual([]);
  expect(fitProblems(m.chain, m.blocks, m.capabilities)).toEqual([]);
  const ids = m.blocks.map((b) => b.id);
  expect(new Set(ids).size).toBe(ids.length);
  const types = new Set(m.blockTypes.map((t) => t.id));
  for (const b of m.blocks) {
    expect(types.has(b.type)).toBe(true);
    for (const p of b.params) {
      if (p.kind === "float") expect(p.min!).toBeLessThanOrEqual(p.max!);
      if (p.kind === "enum" || p.kind === "toggle") expect(p.options!.length).toBeGreaterThan(0);
    }
  }
  for (const t of m.blockTypes) {
    const n = m.blocks.filter((b) => b.type === t.id).length;
    if (t.maxInstances !== null) expect(n).toBeLessThanOrEqual(t.maxInstances);
  }
}

describe("graph", () => {
  it("builds series, parallel groups and rejects loops, orphans and dead ends", () => {
    const s = seriesGraph(["a", "b"]);
    expect(graphProblems(s)).toEqual([]);
    expect(topoOrder(s)).toEqual([INPUT, "b:a", "b:b", OUTPUT]);
    const p = fromLinkedSlots(["a", "", "b", "c"], [true, false, false, false]);
    expect(graphProblems(p)).toEqual([]);
    expect(blocksIn(p)).toEqual(["a", "b", "c"]);
    expect(nesting(p)).toBe(1);
    expect(isLinkable(p)).toBe(true);
    const loop: ChainGraph = { ...s, edges: [...s.edges, { from: "b:b", to: "b:a" }] };
    expect(graphProblems(loop).join()).toMatch(/one input|loops/);
    const orphan: ChainGraph = { nodes: [...s.nodes, { id: "b:z", kind: "block", block: "z" }], edges: s.edges };
    expect(graphProblems(orphan).length).toBeGreaterThan(0);
  });

  it("describes branches longer than one block and nested splits (graph devices only)", () => {
    const g: ChainGraph = {
      nodes: [
        { id: INPUT, kind: "input" }, { id: "s1", kind: "split" }, { id: "b:a", kind: "block", block: "a" }, { id: "b:b", kind: "block", block: "b" },
        { id: "s2", kind: "split" }, { id: "b:c", kind: "block", block: "c" }, { id: "b:d", kind: "block", block: "d" }, { id: "m2", kind: "mix" },
        { id: "m1", kind: "mix" }, { id: OUTPUT, kind: "output" },
      ],
      edges: [
        { from: INPUT, to: "s1" }, { from: "s1", to: "b:a" }, { from: "b:a", to: "b:b" }, { from: "b:b", to: "m1" },
        { from: "s1", to: "s2" }, { from: "s2", to: "b:c" }, { from: "s2", to: "b:d" }, { from: "b:c", to: "m2" }, { from: "b:d", to: "m2" },
        { from: "m2", to: "m1" }, { from: "m1", to: OUTPUT },
      ],
    };
    expect(graphProblems(g)).toEqual([]);
    expect(nesting(g)).toBe(2);
    expect(isLinkable(g)).toBe(false);
    const blocks = ["a", "b", "c", "d"].map((id) => ({ id, type: "fx", label: id, bypassed: false, params: [] }));
    expect(fitProblems(g, blocks, GRAPH_CAPABILITIES)).toEqual([]);
    expect(fitProblems(g, blocks, PEDAL_CAPABILITIES).join()).toMatch(/single blocks/);
  });
});

describe("pedal adapter", () => {
  it("conforms and reports the pedal's own limits as capabilities", () => {
    const m = pedal();
    conforms(m);
    expect(m.capabilities.chain.topology).toBe("linked-slots");
    expect(m.capabilities.chain.maxSlots).toBe(14);
    expect(blocksIn(m.chain)).toHaveLength(12);
    expect(m.chain.nodes.filter((n) => n.fixed).length).toBe(3);
    expect(m.blocks.find((b) => b.id.endsWith("\\amp"))!.params.length).toBeGreaterThan(3);
  });
  it("turns parallel links into a split and a mix", () => {
    const t = new Tree(structuredClone(fx.nodes) as any);
    const r = t.get("root\\app\\router")!;
    const v = structuredClone(r.value) as string[][];
    v[0][1] = "p";
    r.value = v;
    const m = pedalModel(t, "sim", "x", "1");
    conforms(m);
    expect(m.chain.nodes.filter((n) => n.kind === "split")).toHaveLength(1);
  });
});

describe("limits: devices unlike the pedal", () => {
  it("a minimal device (4 slots, series only) conforms and refuses what it cannot do", () => {
    const d = new FakeBackend(MINIMAL_CAPABILITIES, ["a", "b", "c", "d", "e"], seriesGraph(["a", "b"]));
    conforms(d.model());
    expect(() => d.setChain(seriesGraph(["a", "b", "c", "d", "e"]))).toThrow(/at most 4/);
    expect(() => d.setChain(fromLinkedSlots(["a", "b"], [true, false]))).toThrow(/single blocks|nest/);
    expect(d.setChain(seriesGraph(["e", "d"])).chain.edges).toHaveLength(3);
  });
  it("a graph device accepts a long parallel branch the pedal would refuse", () => {
    const d = new FakeBackend(GRAPH_CAPABILITIES, ["a", "b", "c"]);
    const g: ChainGraph = {
      nodes: [{ id: INPUT, kind: "input" }, { id: "s", kind: "split" }, { id: "b:a", kind: "block", block: "a" }, { id: "b:b", kind: "block", block: "b" }, { id: "b:c", kind: "block", block: "c" }, { id: "m", kind: "mix" }, { id: OUTPUT, kind: "output" }],
      edges: [{ from: INPUT, to: "s" }, { from: "s", to: "b:a" }, { from: "b:a", to: "b:b" }, { from: "b:b", to: "m" }, { from: "s", to: "b:c" }, { from: "b:c", to: "m" }, { from: "m", to: OUTPUT }],
    };
    conforms(d.setChain(g));
  });
  it("writes are range-checked and read-only is honoured", () => {
    const d = new FakeBackend(GRAPH_CAPABILITIES, ["a"]);
    expect(() => d.writeParam("a", "gain", 99)).toThrow(/range/);
    expect(d.writeParam("a", "gain", 3).blocks[0].params[0].value).toBe(3);
    expect(() => d.writeParam("a", "nope", 1)).toThrow();
  });
});


describe("neutral chain edits", () => {
  const blocks = ["a", "b", "c", "d", "e"].map((id) => ({ id, type: "fx", label: id, bypassed: false, params: [] }));
  const model = (g: ChainGraph, caps = GRAPH_CAPABILITIES): DeviceModel => ({ kind: "engine", name: "x", version: "1", capabilities: caps, blockTypes: [{ id: "fx", label: "fx", category: "misc", maxInstances: null }], blocks, chain: g });

  it("inserts, moves and removes in series", () => {
    let g = seriesGraph(["a", "b"]);
    g = editGraph(g, { op: "insert", block: "c", after: "a" });
    expect(routingText(g)).toBe("a>c>b");
    g = editGraph(g, { op: "move", block: "a", after: "b" });
    expect(routingText(g)).toBe("c>b>a");
    g = editGraph(g, { op: "remove", block: "b" });
    expect(routingText(g)).toBe("c>a");
    expect(graphProblems(g)).toEqual([]);
  });
  it("builds parallel branches, adds lanes, and collapses a split left with one branch", () => {
    let g = seriesGraph(["a", "b", "c"]);
    g = editGraph(g, { op: "parallel", block: "c", beside: "a" });
    expect(routingText(g)).toBe("(a|c)>b");
    g = editGraph(g, { op: "parallel", block: "b", beside: "a" });
    expect(routingText(g)).toBe("(a|b|c)");
    expect(graphProblems(g)).toEqual([]);
    g = editGraph(g, { op: "series", block: "b" });
    expect(routingText(g)).toBe("(a|c)>b");
    g = editGraph(g, { op: "remove", block: "c" });
    expect(routingText(g)).toBe("a>b");
  });
  it("nests splits and grows long branches on a graph device, and refuses the same on the minimal one", () => {
    let g = seriesGraph(["a", "b", "c", "d"]);
    g = editGraph(g, { op: "parallel", block: "d", beside: "a" });
    g = editGraph(g, { op: "insert", block: "e", after: "a" });
    expect(routingText(g)).toBe("(a>e|d)>b>c");
    expect(graphProblems(g)).toEqual([]);
    g = editGraph(g, { op: "parallel", block: "c", beside: "e" });
    expect(routingText(g)).toBe("(a>(c|e)|d)>b");
    expect(nesting(g)).toBe(2);
    const m = model(seriesGraph(["a", "b"]), { ...MINIMAL_CAPABILITIES, chain: { ...MINIMAL_CAPABILITIES.chain, maxNesting: 0 } });
    expect(() => applyEdit(m, { op: "parallel", block: "b", beside: "a" })).toThrow(/single blocks|nest/);
    expect(() => applyEdit(model(seriesGraph(["a"])), { op: "insert", block: "zz", after: null })).toThrow(/not a block/);
  });
  it("refuses locked blocks, repeats and places that do not exist", () => {
    const g = seriesGraph(["a", "b"], new Set(["a"]));
    expect(() => editGraph(g, { op: "remove", block: "a" })).toThrow(/locked/);
    expect(() => editGraph(g, { op: "move", block: "a", after: "b" })).toThrow(/locked/);
    expect(() => editGraph(g, { op: "insert", block: "a", after: null })).toThrow(/already/);
    expect(() => editGraph(g, { op: "remove", block: "q" })).toThrow(/not in the chain/);
    expect(() => editGraph(g, { op: "series", block: "b" })).toThrow(/alone in a parallel/);
  });
});

describe("the pedal does the same edits as the general implementation", () => {
  const p = (n: string) => `root\\app\\${n}`;
  const run = (edit: ChainEdit) => {
    const t = new Tree(structuredClone(fx.nodes) as any);
    const c = parseChain(t)!;
    const m = pedalModel(t, "sim", "x", "1");
    const viaPedal = chainToGraph(pedalEdit(t, c, edit));
    const viaModel = applyEdit(m, edit);
    return { viaPedal, viaModel, t, c };
  };
  // Same routing when no locked slot is in the way.
  const same: [string, ChainEdit][] = [
    ["remove", { op: "remove", block: p("drive") }],
    ["move gate after eq", { op: "move", block: p("gate"), after: p("eq") }],
    ["parallel drive beside comp", { op: "parallel", block: p("drive"), beside: p("comp") }],
  ];
  for (const [name, edit] of same) it(name, () => { const r = run(edit); expect(routingText(r.viaPedal)).toBe(routingText(r.viaModel)); });

  // Known difference, existing behaviour of chain.ts: when blocks are shifted along to make room they step over
  // the locked amp slot, so a block that was before the amp ends up after it. The general edit keeps the order.
  // Both results must still be sound, hold the same blocks, and do what was asked.
  const shifted: [string, ChainEdit][] = [
    ["insert after gate", { op: "insert", block: p("pitch_time"), after: p("gate") }],
    ["parallel gate beside pitch", { op: "parallel", block: p("gate"), beside: p("pitch") }],
  ];
  for (const [name, edit] of shifted) {
    it(`${name} (shifts across the locked amp)`, () => {
      const { viaPedal, viaModel } = run(edit);
      for (const g of [viaPedal, viaModel]) expect(graphProblems(g)).toEqual([]);
      expect(blocksIn(viaPedal).sort()).toEqual(blocksIn(viaModel).sort());
      expect(routingText(viaPedal)).not.toBe(routingText(viaModel));
      if (edit.op === "parallel") for (const g of [viaPedal, viaModel]) expect(routingText(g)).toContain(`(${edit.block}|${edit.beside})`);
    });
  }

  it("series takes a block out of its group in both", () => {
    const edit: ChainEdit = { op: "parallel", block: p("drive"), beside: p("comp") };
    const t = new Tree(structuredClone(fx.nodes) as any);
    const par = pedalEdit(t, parseChain(t)!, edit);
    const back = routingText(chainToGraph(pedalEdit(t, par, { op: "series", block: p("drive") })));
    const m = pedalModel(t, "sim", "x", "1");
    const viaModel = routingText(editGraph(editGraph(m.chain, edit), { op: "series", block: p("drive") }));
    expect(back).toBe(viaModel);
    expect(back).not.toContain("(");
  });
});
