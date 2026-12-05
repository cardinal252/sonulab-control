import { describe, expect, it } from "vitest";
import fx from "../../public/tree.json";
import { Tree } from "./model";
import { inParallel, leftParallel, chainItems, nextOccupied, parallelGroups, parallelLane, seriesGroup, withLink, chainToValue, hasSpecialRouting, inserted, insertedAt, isBlock, moved, neighbourSlot, parseChain, removed, swapped, validateRouter } from "./chain";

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
  it("swapped trades two blocks and leaves the links in place; locked blocks refuse", () => {
    const c = parseChain(tree())!;
    const [a, b, d] = occ(c);
    const withP = withLink(c, a, true);
    const s = swapped(withP, a, d);
    expect(s.slots[a]).toBe(c.slots[d]);
    expect(s.slots[d]).toBe(c.slots[a]);
    expect(s.links).toEqual(withP.links);
    expect(parallelGroups(s)).toEqual([[a, b]]);
    const amp = c.slots.indexOf("root\\app\\amp");
    expect(() => swapped(c, a, amp)).toThrow(/locked/);
    expect(() => swapped(c, a, a)).toThrow();
    const empty = c.slots.findIndex((p) => !p);
    expect(() => swapped(c, a, empty)).toThrow();
  });
  it("parallelLane puts a block in a new lane after the last block of a group, from either side", () => {
    const t = tree();
    const c = parseChain(t)!;
    const [a, b, d, e] = occ(c);
    // from the right: block e joins the pair-to-be a||b
    const one = withLink(c, a, true);
    const joined = parallelLane(one, e, b, t);
    const g = parallelGroups(joined)[0];
    expect(g.map((i) => joined.slots[i])).toEqual([c.slots[a], c.slots[b], c.slots[e]]);
    // from the left: block a becomes a lane after d
    const left = parallelLane(c, a, d, t);
    const lg = parallelGroups(left)[0];
    expect(lg.map((i) => left.slots[i])).toContain(c.slots[a]);
    expect(lg.map((i) => left.slots[i])).toContain(c.slots[d]);
    // the block right after is simply linked
    expect(parallelGroups(parallelLane(c, b, a, t))).toEqual([[a, b]]);
    expect(() => parallelLane(c, a, a, t)).toThrow();
    expect(() => validateRouter(t, chainToValue(joined))).not.toThrow();
    expect(() => validateRouter(t, chainToValue(left))).not.toThrow();
    const amp = c.slots.indexOf("root\\app\\amp");
    expect(() => parallelLane(c, amp, a, t)).toThrow(/locked/);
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

import { SLOTS, DEFAULT_LINK, PARALLEL_LINK, ROUTER, chainFromValue, chainLines, type Chain } from "./chain";

const B = (n: number | string) => `root\\app\\b${n}`;
const blocksTree = (n = 16) => new Tree(Array.from({ length: n }, (_, i) => ({ path: B(i), meta: { type: "item", item_type: "block" } })));
/** A chain with the given slot contents ("" = empty), optional locked slots and link overrides. */
const mk = (filled: number[], fixed: number[] = [], links: Record<number, string> = {}): Chain => ({
  slots: Array.from({ length: SLOTS }, (_, i) => (filled.includes(i) ? B(i) : "")),
  fixed: Array.from({ length: SLOTS }, (_, i) => fixed.includes(i)),
  links: Array.from({ length: SLOTS }, (_, i) => (i === SLOTS - 1 ? "" : links[i] ?? DEFAULT_LINK)),
});
const occ = (c: Chain) => c.slots.map((s, i) => (s ? i : -1)).filter((i) => i >= 0);

describe("chain edge cases", () => {
  it("parses a router without lock data, and rejects malformed values", () => {
    const flat = Array.from({ length: SLOTS * 2 - 1 }, (_, i) => (i % 2 ? "s" : ""));
    const t = new Tree([{ path: ROUTER, meta: { value: [flat] } }]);
    expect(parseChain(t)!.fixed.every((f) => !f)).toBe(true);
    expect(parseChain(new Tree([]))).toBeNull();
    expect(() => chainFromValue("x")).toThrow("27 entries");
    expect(() => chainFromValue([flat.slice(1)])).toThrow("27 entries");
    expect(() => chainFromValue([[...flat.slice(0, -1), 5]])).toThrow("must be strings");
    expect(() => validateRouter(new Tree([]), [flat])).toThrow("no router");
  });

  it("refuses to link empty slots or a block with nothing after it, and ignores non-parallel links when resetting a group", () => {
    const c = mk([2, 5]);
    expect(() => withLink(c, 3, true)).toThrow("nothing in that slot");
    expect(() => withLink(c, 5, true)).toThrow("no block after");
    expect(() => withLink(mk([2, 5], [], { 2: "x" }), 2, true)).toThrow("does not understand");
    expect(seriesGroup(c, [2, 5]).links).toEqual(c.links);
    expect(seriesGroup(withLink(c, 2, true), [2, 5]).links[2]).toBe(DEFAULT_LINK);
  });

  it("moves blocks to and from the last slot, taking the default link along", () => {
    const c = mk([0, 13]);
    const m = moved(c, 13, 5);
    expect(occ(m)).toEqual([0, 5]);
    expect(m.links[13]).toBe("");
    const back = moved(m, 5, 13);
    expect(occ(back)).toEqual([0, 13]);
    expect(() => moved(mk([1], [2]), 1, 2)).toThrow("locked");
    expect(() => moved(c, 1, 2)).toThrow("empty slot");
  });

  it("refuses to insert into a locked slot", () => {
    expect(() => inserted(mk([0], [3]), 3, B(9), blocksTree())).toThrow("locked slots cannot be changed");
  });

  it("validates routers: only known blocks, no duplicates, locked slots kept, no new special tokens", () => {
    const base = mk([0, 1], [0]);
    const t = new Tree([...blocksTree().nodes.values()].map((n) => ({ path: n.path, meta: n.meta })).concat([{ path: ROUTER, meta: { value: chainToValue(base), fixed: [[true, ...Array(26).fill(false)]] } }]));
    expect(validateRouter(t, chainToValue(base))).toEqual(chainToValue(base));
    expect(() => validateRouter(t, chainToValue({ ...base, slots: base.slots.map((s, i) => (i === 1 ? "root\\app\\nope" : s)) }))).toThrow("not a block");
    expect(() => validateRouter(t, chainToValue({ ...base, slots: base.slots.map((s, i) => (i === 1 ? B(0) : s)) }))).toThrow("more than once");
    expect(() => validateRouter(t, chainToValue({ ...base, slots: base.slots.map((s, i) => (i === 0 ? B(5) : s)) }))).toThrow("slot 0 is locked");
    expect(() => validateRouter(t, chainToValue({ ...base, links: base.links.map((l, i) => (i === 3 ? "weird" : l)) }))).toThrow('unknown routing token "weird"');
  });

  it("accepts a special token the device already had, once", () => {
    const withTok = mk([0, 1], [], { 4: "weird" });
    const t = new Tree([...blocksTree().nodes.values()].map((n) => ({ path: n.path, meta: n.meta })).concat([{ path: ROUTER, meta: { value: chainToValue(withTok) } }]));
    expect(validateRouter(t, chainToValue(withTok))).toEqual(chainToValue(withTok));
    expect(() => validateRouter(t, chainToValue({ ...withTok, links: withTok.links.map((l, i) => (i === 6 ? "weird" : l)) }))).toThrow("unknown routing token");
  });

  describe("insertedAt", () => {
    const t = blocksTree();
    it("rejects bad wires and non-blocks", () => {
      expect(() => insertedAt(mk([0]), -1, B(9), t)).toThrow("does not exist");
      expect(() => insertedAt(mk([0]), 1.5, B(9), t)).toThrow("does not exist");
      expect(() => insertedAt(mk([0]), SLOTS + 1, B(9), t)).toThrow("does not exist");
      expect(() => insertedAt(mk([0]), 1, "root\\app\\zzz", t)).toThrow("not a block");
      expect(() => insertedAt(mk([0]), 1, B(0), t)).toThrow("already in the chain");
      expect(() => insertedAt(mk([0], [1]), 1, B(9), t)).toThrow("locked");
    });
    it("shifts blocks right into the next free slot, skipping locked ones", () => {
      const r = insertedAt(mk([1, 2], [3]), 1, B(9), t);
      expect(r.slots[1]).toBe(B(9));
      expect(occ(r)).toEqual([1, 2, 4]);
      expect(r.fixed[3]).toBe(true);
    });
    it("shifts left when nothing to the right is free (wire at the end, or after a full tail)", () => {
      const full = mk([...Array(SLOTS).keys()].filter((i) => i !== 5));
      const l = insertedAt(full, 8, B(15), t); // right side full from 8: takes slot 7, earlier ones shift into 5
      expect(l.slots[7]).toBe(B(15));
      expect(l.slots[5]).not.toBe("");
      const end = insertedAt(mk([12, 13].concat([0]), [], {}), SLOTS, B(15), t);
      expect(end.slots[13]).toBe(B(15));
      expect(end.slots[12]).toBe(B(13));
      expect(end.slots[11]).toBe(B(12));
      expect(end.links[13]).toBe("");
    });
    it("shifts left across locked slots and keeps their links tidy", () => {
      const c = mk([...Array(SLOTS).keys()].filter((i) => i !== 1 && i !== 3), [2]);
      const r = insertedAt(c, 5, B(15), t);
      expect(r.slots[4]).toBe(B(15));
      expect(r.slots[2]).toBe(B(2)); // locked stays
      expect(r.links[4]).toBe(DEFAULT_LINK);
    });
    it("refuses when there is no room: at the very start, or locked or full to the left", () => {
      const full = mk([...Array(SLOTS).keys()]);
      expect(() => insertedAt(full, 0, B(15), t)).toThrow("No free slot");
      expect(() => insertedAt(full, 5, B(15), t)).toThrow("No free slot");
      expect(() => insertedAt(mk([...Array(SLOTS).keys()], [4]), 5, B(15), t)).toThrow("locked");
      expect(() => insertedAt(mk([...Array(SLOTS).keys()].filter((i) => i !== 0), [4]), 5, B(15), t)).toThrow("locked");
    });
    it("falls back to the default link when the neighbour's link is empty", () => {
      const c = mk([...Array(SLOTS).keys()].filter((i) => i !== 2), [], { 4: "" });
      const r = insertedAt(c, 5, B(15), t);
      expect(r.links[3]).toBe(DEFAULT_LINK);
    });
  });

  it("neighbourSlot and chainLines", () => {
    expect(neighbourSlot(mk([], [3]), 2, 1)).toBe(4);
    expect(neighbourSlot(mk([]), 0, -1)).toBeNull();
    expect(chainLines(5).map((l) => l.length)).toEqual([5, 5, 4]);
  });

  describe("swapped", () => {
    it("trades two blocks and keeps every link where it is", () => {
      const c = mk([1, 2, 5], [], { 1: PARALLEL_LINK });
      const r = swapped(c, 1, 5);
      expect(r.slots[1]).toBe(B(5));
      expect(r.slots[5]).toBe(B(1));
      expect(r.links).toEqual(c.links);
    });
    it("rejects the same slot, an empty slot and locked blocks", () => {
      expect(() => swapped(mk([1, 2]), 1, 1)).toThrow("different block");
      expect(() => swapped(mk([1, 2]), 1, 5)).toThrow("both slots");
      expect(() => swapped(mk([1, 2], [2]), 1, 2)).toThrow("locked");
    });
  });

  describe("leftParallel", () => {
    const t = blocksTree();
    it("takes a block out of its group and keeps it in place, in series", () => {
      const c = mk([1, 2, 3], [], { 1: PARALLEL_LINK, 2: PARALLEL_LINK });
      const r = leftParallel(c, 3);
      expect(r.slots).toEqual(c.slots);
      expect(r.links[2]).toBe(DEFAULT_LINK);
      expect(parallelGroups(r).map((g) => g.map((i) => r.slots[i]))).toEqual([[B(1), B(2)]]);
    });
    it("a block in the middle leaves both of its links, even next to a locked block", () => {
      const c = mk([1, 2, 3], [1], { 1: PARALLEL_LINK, 2: PARALLEL_LINK });
      const r = leftParallel(c, 2);
      expect(r.links[1]).toBe(DEFAULT_LINK);
      expect(r.links[2]).toBe(DEFAULT_LINK);
      expect(parallelGroups(r)).toEqual([]);
    });
    it("refuses a block that is not in parallel, or an empty slot", () => {
      expect(() => leftParallel(mk([1, 2]), 1)).toThrow("not in parallel");
      expect(() => leftParallel(mk([1, 2]), 5)).toThrow("nothing");
      expect(inParallel(mk([1, 2], [], { 1: PARALLEL_LINK }), 2)).toBe(true);
    });
  });

  describe("parallelLane", () => {
    const t = blocksTree();
    it("rejects bad requests", () => {
      expect(() => parallelLane(mk([1, 2]), 1, 1, t)).toThrow("different block");
      expect(() => parallelLane(mk([1, 2]), 1, 5, t)).toThrow("both slots");
      expect(() => parallelLane(mk([1, 2], [1]), 1, 2, t)).toThrow("locked");
    });
    it("links a block that is already right after the target", () => {
      expect(parallelLane(mk([1, 2]), 2, 1, t).links[1]).toBe(PARALLEL_LINK);
    });
    it("takes a block from the left and puts it after the target, healing its old place", () => {
      const r = parallelLane(mk([1, 4, 8]), 1, 8, t);
      expect(r.slots[1]).toBe("");
      expect(r.slots[9]).toBe(B(1));
      expect(r.links[8]).toBe(PARALLEL_LINK);
    });
    it("takes a block from the right and puts it after the target", () => {
      const r = parallelLane(mk([1, 4, 8]), 8, 1, t);
      expect(r.slots[8]).toBe("");
      expect(r.slots[2]).toBe(B(8));
      expect(r.links[1]).toBe(PARALLEL_LINK);
    });
    it("grows an existing group by one lane and leaves the next block in series", () => {
      const c = mk([1, 2, 5, 6], [], { 1: PARALLEL_LINK });
      const r = parallelLane(c, 5, 2, t);
      expect(parallelGroups(r).map((g) => g.map((i) => r.slots[i]))).toEqual([[B(1), B(2), B(5)]]);
    });
    it("shifts later blocks along and fails when a locked block is in the way", () => {
      const r = parallelLane(mk([1, 2, 3, 6]), 6, 1, t);
      expect(r.slots[2]).toBe(B(6));
      expect(r.slots[3]).toBe(B(2));
    });
    it("with a locked block right after the target, puts the block before it instead", () => {
      // slot 2 is locked, so block 6 cannot go after slot 1: it takes slot 0 and runs in parallel with 1
      const r = parallelLane(mk([1, 2, 3, 6], [2]), 6, 1, t);
      expect(r.slots[0]).toBe(B(6));
      expect(r.slots[1]).toBe(B(1));
      expect(r.slots[2]).toBe(B(2));
      expect(r.links[0]).toBe(PARALLEL_LINK);
    });
    it("runs a block in parallel with a locked Delay that is followed by a locked Reverb", () => {
      // 10 is movable, 11 (Delay) and 12 (Reverb) are locked; slot 9 is free
      const r = parallelLane(mk([3, 10, 11, 12], [11, 12]), 3, 11, t);
      expect(r.slots[11]).toBe(B(11));
      expect(r.slots[12]).toBe(B(12));
      expect(r.slots[9]).toBe(B(10)); // the movable block made room by shifting left
      expect(parallelGroups(r).map((g) => g.map((i) => r.slots[i]))).toEqual([[B(3), B(11)]]);
    });
    it("gives up when there is no free slot on either side of a locked neighbour", () => {
      const all = Array.from({ length: SLOTS }, (_, i) => i);
      expect(() => parallelLane(mk(all.filter((i) => i !== 6), [2]), 6, 1, t)).toThrow();
    });
  });
});
