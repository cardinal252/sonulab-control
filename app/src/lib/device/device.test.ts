import { describe, expect, it } from "vitest";
import fx from "../../../public/tree.json";
import { Tree } from "../model";
import { FakeBackend, GRAPH_CAPABILITIES, MINIMAL_CAPABILITIES } from "./fake";
import { INPUT, OUTPUT, blocksIn, fitProblems, fromLinkedSlots, graphProblems, isLinkable, nesting, seriesGraph, topoOrder } from "./graph";
import { PEDAL_CAPABILITIES, pedalModel } from "./pedal";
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
