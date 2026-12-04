import { describe, expect, it } from "vitest";
import fx from "../../public/tree.json";
import { Tree } from "./model";
import { chainItems, nextOccupied, parallelGroups, parallelWith, seriesGroup, withLink, chainToValue, hasSpecialRouting, inserted, insertedAt, isBlock, moved, neighbourSlot, parseChain, removed, validateRouter } from "./chain";

const tree = () => new Tree(fx.nodes as any);
const chain = () => parseChain(tree())!;
const names = (c: { slots: string[] }) => c.slots.map((s) => s.split("\\").pop());
const p = (n: string) => `root\\app\\${n}`;

describe("chain model", () => {
  it("parses 14 slots and the locked amp, delay and reverb positions", () => {
    const c = chain();
    expect(c.slots).toHaveLength(14);
    expect(c.fixed.flatMap((f, i) => (f ? [i] : []))).toEqual([6, 11, 12]);
    expect(chainToValue(c)).toEqual(tree().get("root\\app\\router")!.value);
  });
  it("replays the observed VoidX move: EQ from slot 8 to slot 4", () => {
    const m = moved(chain(), 8, 4);
    expect(names(m).join(" ")).toBe("gate pitch exp comp eq mod_pre amp drive ir  mod delay reverb ");
  });
  it("shifts over empty slots and is reversible", () => {
    const m = moved(chain(), 0, 9);
    expect(m.slots[9]).toBe(p("gate"));
    expect(m.slots[6]).toBe(p("amp"));
    expect(moved(m, 9, 0)).toEqual(chain());
  });
  it("refuses locked, empty and out-of-range moves", () => {
    const c = chain();
    expect(() => moved(c, 6, 5)).toThrow(/locked/);
    expect(() => moved(c, 5, 6)).toThrow(/locked/);
    expect(() => moved(c, 9, 2)).toThrow(/empty/);
    expect(() => moved(c, 0, 14)).toThrow();
  });
  it("inserts only existing, unused blocks into empty unlocked slots", () => {
    const t = tree(), c = chain();
    expect(inserted(c, 9, p("pitch_time"), t).slots[9]).toBe(p("pitch_time"));
    expect(() => inserted(c, 9, p("gate"), t)).toThrow(/already/);
    expect(() => inserted(c, 0, p("pitch_time"), t)).toThrow(/not empty/);
    expect(() => inserted(c, 13, p("nope"), t)).toThrow();
    expect(() => inserted(c, 13, "root\\sys\\_name", t)).toThrow();
    expect(isBlock(t, p("gate"))).toBe(true);
    expect(isBlock(t, p("gate\\threshold"))).toBe(false);
  });
  it("removes only unlocked, filled slots", () => {
    const c = chain();
    expect(removed(c, 1).slots[1]).toBe("");
    for (const i of [6, 11, 12]) expect(() => removed(c, i)).toThrow(/locked/);
    expect(() => removed(c, 9)).toThrow(/empty/);
  });
  it("validates whole-list writes", () => {
    const t = tree();
    const good = chainToValue(moved(chain(), 8, 4));
    expect(validateRouter(t, good)).toEqual(good);
    const dup = chain(); dup.slots[9] = p("gate");
    expect(() => validateRouter(t, chainToValue(dup))).toThrow(/more than once/);
    const lock = chain(); [lock.slots[6], lock.slots[7]] = [lock.slots[7], lock.slots[6]];
    expect(() => validateRouter(t, chainToValue(lock))).toThrow(/locked/);
    for (const v of [null, [], [[]], [["a"]]]) expect(() => validateRouter(t, v)).toThrow();
  });
  it("keeps unknown link tokens verbatim and moves them with their slot", () => {
    const t = tree();
    const v = structuredClone(t.get("root\\app\\router")!.value) as string[][];
    v[0][17] = "x"; // made-up token after slot 8 (EQ)
    t.apply([{ path: "root\\app\\router", value: v }]);
    const c = parseChain(t)!;
    expect(chainToValue(c)).toEqual(v);
    expect(hasSpecialRouting(c)).toBe(true);
    expect(hasSpecialRouting(chain())).toBe(false);
    const m = moved(c, 8, 4);
    expect(m.slots[4]).toBe(p("eq"));
    expect(m.links[4]).toBe("x");
    expect(m.links[8]).toBe("s");
    expect((chainToValue(m) as string[][])[0][9]).toBe("x");
    expect(validateRouter(t, chainToValue(m))).toEqual(chainToValue(m));
    expect(removed(c, 8).links[8]).toBe("x");
    expect(inserted(c, 9, p("pitch_time"), t).links).toEqual(c.links);
    const invented = structuredClone(t.get("root\\app\\router")!.value) as string[][];
    invented[0][1] = "y";
    expect(() => validateRouter(tree(), invented)).toThrow(/unknown routing token/);
  });
  it("finds the neighbouring unlocked slot for keyboard moves", () => {
    const c = chain();
    expect(neighbourSlot(c, 5, 1)).toBe(7);
    expect(neighbourSlot(c, 7, -1)).toBe(5);
    expect(neighbourSlot(c, 0, -1)).toBeNull();
    expect(neighbourSlot(c, 13, 1)).toBeNull();
  });
});

describe("insert on a wire", () => {
  const dyn = p("dyna_comp");
  it("takes an empty slot as is", () => {
    const t = tree();
    const c = insertedAt(parseChain(t)!, 9, dyn, t);
    expect(c.slots[9]).toBe(dyn);
    expect(c.slots.filter(Boolean)).toHaveLength(parseChain(t)!.slots.filter(Boolean).length + 1);
  });
  it("shifts later blocks to the next empty slot, jumping over fixed ones", () => {
    const t = tree();
    const c = insertedAt(parseChain(t)!, 10, dyn, t);
    expect(names(c).slice(10)).toEqual(["dyna_comp", "delay", "reverb", "mod"]);
    expect(c.fixed).toEqual(parseChain(t)!.fixed);
  });
  it("never moves a fixed block: refuses when the target slot is fixed", () => {
    const t = tree();
    for (const k of [6, 11, 12]) expect(() => insertedAt(parseChain(t)!, k, dyn, t)).toThrow(/locked/);
  });
  it("the end wire shifts earlier blocks left when the last slot is taken", () => {
    const t = tree();
    const c = parseChain(t)!;
    const full = { ...c, slots: c.slots.map((s, i) => (i === 13 ? p("pitch_time") : s)) };
    const r = insertedAt(full, 14, dyn, t);
    expect(names(r).slice(-1)).toEqual(["dyna_comp"]);
    expect(r.slots[12]).toBe(p("reverb"));
    expect(names(r)).toContain("pitch_time");
  });
  it("refuses when nothing can shift, and rejects duplicates", () => {
    const t = tree();
    const c = parseChain(t)!;
    const jam = { ...c, slots: c.slots.map((s, i) => s || (i === 9 ? p("pitch_time") : i === 13 ? p("crossover") : s)) };
    expect(() => insertedAt(jam, 10, dyn, t)).toThrow(/free slot|locked/);
    expect(() => insertedAt(c, 9, p("gate"), t)).toThrow(/already/);
  });
  it("round-trips through validateRouter", () => {
    const t = tree();
    const c = insertedAt(parseChain(t)!, 10, dyn, t);
    expect(() => validateRouter(t, chainToValue(c))).not.toThrow();
  });
});

describe("parallel links (series | parallel between adjacent blocks)", () => {
  const occ = (c: ReturnType<typeof chain>) => c.slots.flatMap((p, i) => (p ? [i] : []));
  it("a Parallel link groups two adjacent blocks; further parallel links extend the group; empties between members are absorbed", () => {
    const c = chain();
    const [a, b, d] = occ(c);
    const one = withLink(c, a, true);
    expect(parallelGroups(one)).toEqual([[a, b]]);
    const two = withLink(one, b, true);
    expect(parallelGroups(two)).toEqual([[a, b, d]]);
    expect(chainItems(two).filter((it) => it.slots.length === 1 && c.slots[it.slots[0]]).length).toBeLessThan(occ(c).length);
    expect(chainItems(chain()).every((it) => it.slots.length === 1)).toBe(true);
    expect(chainItems(chain())).toHaveLength(14);
  });
  it("Series restores it, and special tokens are never edited", () => {
    const c = withLink(chain(), occ(chain())[0], true);
    expect(parallelGroups(seriesGroup(c, parallelGroups(c)[0]))).toEqual([]);
    expect(parallelGroups(withLink(c, occ(c)[0], false))).toEqual([]);
    const odd = { ...chain(), links: chain().links.map((l, i) => (i === occ(chain())[0] ? "x" : l)) };
    expect(() => withLink(odd, occ(odd)[0], true)).toThrow(/does not understand/);
    expect(hasSpecialRouting(withLink(chain(), occ(chain())[0], true))).toBe(false);
  });
  it("moving or removing a block out of a group puts its links back to series; other odd tokens are preserved", () => {
    const base = chain();
    const [a, b] = occ(base);
    const grouped = withLink(base, a, true);
    expect(parallelGroups(removed(grouped, b))).toEqual([]);
    expect(removed(grouped, b).links[a]).toBe("s");
    const free = base.slots.findIndex((p, i) => !p && !base.fixed[i]);
    expect(parallelGroups(moved(grouped, a, free))).toEqual([]);
    const odd = { ...base, links: base.links.map((l, i) => (i === 10 ? "x" : l)) };
    expect(moved(withLink(odd, a, true), a, free).links.filter((l) => l === "x")).toHaveLength(1);
  });
  it("parallelWith links adjacent blocks, first moves a distant one next to the target, and fixed blocks may be targets", () => {
    const t = tree();
    const c = parseChain(t)!;
    const [a, b, d] = occ(c);
    expect(parallelGroups(parallelWith(c, a, b))).toEqual([[a, b]]);
    const far = parallelWith(c, a, d);
    const g = parallelGroups(far)[0];
    expect(g.map((i) => far.slots[i]).sort()).toEqual([c.slots[a], c.slots[d]].sort());
    expect(nextOccupied(far, g[0])).toBe(g[1]);
    const amp = c.slots.indexOf("root\\app\\amp");
    const next = nextOccupied(c, amp);
    expect(parallelGroups(parallelWith(c, next, amp))).toEqual([[amp, next]]);
    expect(() => parallelWith(c, amp, next)).toThrow(/locked/);
    expect(() => validateRouter(t, chainToValue(far))).not.toThrow();
  });
});

describe("chain lines", () => {
  it("wraps 14 slots into lines of 7, 5 or 4 numbered in order", async () => {
    const { chainLines } = await import("./chain");
    expect(chainLines(7).map((l) => l.length)).toEqual([7, 7]);
    expect(chainLines(5).map((l) => l.length)).toEqual([5, 5, 4]);
    expect(chainLines(4).map((l) => l.length)).toEqual([4, 4, 4, 2]);
    expect(chainLines(7).flat()).toEqual(Array.from({ length: 14 }, (_, i) => i));
  });
});
