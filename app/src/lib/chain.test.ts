import { describe, expect, it } from "vitest";
import fx from "../../public/tree.json";
import { Tree } from "./model";
import { chainToValue, hasSpecialRouting, inserted, isBlock, moved, neighbourSlot, parseChain, removed, validateRouter } from "./chain";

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
