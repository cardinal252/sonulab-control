// Signal chain model: `root\app\router` as 14 slots (mirrors crates/core/src/chain.rs).
// Operations return a NEW chain; nothing here talks to the device.
import type { Tree } from "./model";
import { t } from "./i18n.svelte";

export const ROUTER = "root\\app\\router";
export const SLOTS = 14;

/** `links[i]` is the token after slot i ("s" in every capture; unexplained, kept verbatim). The last slot has none (""). */
export interface Chain { slots: string[]; fixed: boolean[]; links: string[] }

export const DEFAULT_LINK = "s";
/**
 * The token for a Parallel link as the pedal stores it: lowercase "p" (Series is "s"). VoidX writes uppercase "P" and
 * the pedal accepts it and stores "p" (tested on a real pedal), so "P" is read as "p". Not yet sent to a pedal by this app.
 */
export const PARALLEL_LINK = "p";
/** True when a link token is neither "s" nor the "P" (parallel): routing this app does not understand and never edits. */
export const hasSpecialRouting = (c: Chain): boolean => c.links.slice(0, SLOTS - 1).some((l) => l !== DEFAULT_LINK && l !== PARALLEL_LINK);

/** The next / previous occupied slot after / before `i`, or -1. */
export const nextOccupied = (c: Chain, i: number): number => { for (let j = i + 1; j < SLOTS; j++) if (c.slots[j]) return j; return -1; };
export const prevOccupied = (c: Chain, i: number): number => { for (let j = i - 1; j >= 0; j--) if (c.slots[j]) return j; return -1; };

/**
 * How the chain is laid out: every slot is an item, except that blocks joined by Parallel links form one
 * group (A || B || C), which is one item (empty slots between its members are not shown). A link sits
 * after the lower of the two blocks it joins and means "the next block runs in parallel with this one".
 */
export function chainItems(c: Chain): { slots: number[] }[] {
  const items: { slots: number[] }[] = [];
  for (let i = 0; i < SLOTS; i++) {
    if (!c.slots[i]) { items.push({ slots: [i] }); continue; }
    const g = [i];
    for (;;) {
      const last = g[g.length - 1];
      const j = nextOccupied(c, last);
      if (j < 0 || c.links[last] !== PARALLEL_LINK) break;
      g.push(j);
    }
    items.push({ slots: g });
    i = g[g.length - 1];
  }
  return items;
}

/** Parallel groups only (two or more blocks). */
export const parallelGroups = (c: Chain): number[][] => chainItems(c).filter((it) => it.slots.length > 1).map((it) => it.slots);

/** Series -> parallel (or back) for the link after the block in slot `a`. Both blocks must exist; special tokens are never touched. */
export function withLink(c: Chain, a: number, parallel: boolean): Chain {
  slotOk(a);
  if (!c.slots[a]) fail("nothing in that slot");
  if (nextOccupied(c, a) < 0) fail("there is no block after it to link to");
  const cur = c.links[a];
  if (cur !== DEFAULT_LINK && cur !== PARALLEL_LINK) fail("this link uses routing the app does not understand");
  const links = [...c.links];
  links[a] = parallel ? PARALLEL_LINK : DEFAULT_LINK;
  return { ...c, links };
}

/** Every link inside a group back to Series. */
export function seriesGroup(c: Chain, group: number[]): Chain {
  const links = [...c.links];
  for (const i of group.slice(0, -1)) if (links[i] === PARALLEL_LINK) links[i] = DEFAULT_LINK;
  return { ...c, links };
}

/** A block leaving (or arriving at) a place must not drag its neighbours into a parallel group by accident: its parallel links go back to Series. */
function breakParallel(c: Chain, slot: number): Chain {
  const links = [...c.links];
  const p = prevOccupied(c, slot);
  if (p >= 0 && links[p] === PARALLEL_LINK) links[p] = DEFAULT_LINK;
  if (slot < SLOTS - 1 && links[slot] === PARALLEL_LINK) links[slot] = DEFAULT_LINK;
  return { ...c, links };
}

/** True when the block in `slot` runs in parallel with a neighbour. */
export function inParallel(c: Chain, slot: number): boolean {
  const p = prevOccupied(c, slot);
  return (slot < SLOTS - 1 && c.links[slot] === PARALLEL_LINK && nextOccupied(c, slot) >= 0) || (p >= 0 && c.links[p] === PARALLEL_LINK);
}

/** Take the block in `slot` out of its parallel group, leaving it where it is in series. */
export function leftParallel(c: Chain, slot: number): Chain {
  slotOk(slot);
  if (!c.slots[slot]) fail("nothing in that slot");
  if (!inParallel(c, slot)) fail("that block is not in parallel with anything");
  return breakParallel(c, slot);
}

const fail = (msg: string): never => { throw new Error(msg); };

/** Block instances: `item` nodes of type `block` directly under root\app. */
export function isBlock(tree: Tree, path: string): boolean {
  const n = tree.get(path);
  return !!n && path.startsWith("root\\app\\") && n.type === "item" && n.itemType === "block";
}

export function parseChain(tree: Tree): Chain | null {
  const n = tree.get(ROUTER);
  if (!n) return null;
  const fixedFlat: boolean[] = Array.isArray(n.meta.fixed?.[0]) ? n.meta.fixed[0] : [];
  return chainFromValue(n.value, fixedFlat);
}

export function chainFromValue(value: unknown, fixedFlat: boolean[] = []): Chain {
  const entries = Array.isArray(value) && value.length === 1 ? value[0] : null;
  if (!Array.isArray(entries) || entries.length !== SLOTS * 2 - 1) fail(`router list must have ${SLOTS * 2 - 1} entries`);
  const slots: string[] = [];
  const links: string[] = [];
  entries.forEach((e: unknown, i: number) => {
    if (typeof e !== "string") fail("router entries must be strings");
    (i % 2 === 0 ? slots : links).push(i % 2 === 1 && e === "P" ? PARALLEL_LINK : (e as string));
  });
  links.push("");
  return { slots, fixed: slots.map((_, i) => !!fixedFlat[2 * i]), links };
}

export function chainToValue(c: Chain): unknown {
  const e: string[] = [];
  c.slots.forEach((s, i) => { if (i) e.push(c.links[i - 1]); e.push(s); });
  return [e];
}

const slotOk = (i: number) => { if (!Number.isInteger(i) || i < 0 || i >= SLOTS) fail(`slot ${i} does not exist`); };

export function moved(c: Chain, from: number, to: number): Chain {
  slotOk(from); slotOk(to);
  if (c.fixed[from] || c.fixed[to]) fail("locked slots cannot be moved");
  if (!c.slots[from]) fail("nothing to move in an empty slot");
  c = breakParallel(c, from);
  const lo = Math.min(from, to), hi = Math.max(from, to);
  const pos: number[] = [];
  for (let i = lo; i <= hi; i++) if (!c.fixed[i]) pos.push(i);
  // A slot's link token travels with it; a slot arriving from the last position gets the default.
  const contents = pos.map((i) => [c.slots[i], i < SLOTS - 1 ? c.links[i] : DEFAULT_LINK] as const);
  const [item] = contents.splice(pos.indexOf(from), 1);
  contents.splice(pos.indexOf(to), 0, item);
  const slots = [...c.slots];
  const links = [...c.links];
  pos.forEach((i, k) => { slots[i] = contents[k][0]; if (i < SLOTS - 1) links[i] = contents[k][1]; });
  return breakParallel({ ...c, slots, links }, to);
}

export function inserted(c: Chain, slot: number, path: string, tree: Tree): Chain {
  slotOk(slot);
  if (c.fixed[slot]) fail("locked slots cannot be changed");
  if (c.slots[slot]) fail("slot is not empty");
  if (!isBlock(tree, path)) fail(`${path} is not a block`);
  if (c.slots.includes(path)) fail(`${path} is already in the chain`);
  const slots = [...c.slots];
  slots[slot] = path;
  return breakParallel({ ...c, slots }, slot);
}

export function removed(c: Chain, slot: number): Chain {
  slotOk(slot);
  if (c.fixed[slot]) fail("locked slots cannot be removed");
  if (!c.slots[slot]) fail("slot is already empty");
  c = breakParallel(c, slot);
  const slots = [...c.slots];
  slots[slot] = "";
  return { ...c, slots };
}

/** Mirror of `Tree::validate_router_write`: returns the normalised value or throws. */
export function validateRouter(tree: Tree, value: unknown): unknown {
  const cur = parseChain(tree) ?? fail("no router");
  const next = chainFromValue(value, cur.fixed.flatMap((f, i) => (i ? [false, f] : [f])));
  const seen = new Set<string>();
  // Link tokens are read-only: the proposal may not contain a special token the device did not have.
  const special = (l: string) => l !== DEFAULT_LINK && l !== PARALLEL_LINK;
  const known = cur.links.slice(0, SLOTS - 1).filter(special);
  for (const l of next.links.slice(0, SLOTS - 1).filter(special)) {
    const k = known.indexOf(l);
    if (k < 0) fail(`unknown routing token "${l}"`);
    known.splice(k, 1);
  }
  next.slots.forEach((p, i) => {
    if (p) {
      if (!isBlock(tree, p)) fail(`${p} is not a block`);
      if (seen.has(p)) fail(`${p} appears more than once`);
      seen.add(p);
    }
    if (cur.fixed[i] && p !== cur.slots[i]) fail(`slot ${i} is locked`);
  });
  return chainToValue(next);
}

/** Slot `from` moved one step towards `dir`, skipping locked slots; null if impossible. */
export function neighbourSlot(c: Chain, from: number, dir: -1 | 1): number | null {
  for (let i = from + dir; i >= 0 && i < SLOTS; i += dir) if (!c.fixed[i]) return i;
  return null;
}

/**
 * Insert `path` on the wire before slot `wire` (0 = start, 14 = end): the block takes that slot and
 * the blocks from there on shift one place towards the next empty slot, skipping fixed slots (which
 * never move). If the slot itself is fixed, or there is no empty slot to shift into, it is refused.
 */
export function insertedAt(c: Chain, wire: number, path: string, tree: Tree): Chain {
  if (!Number.isInteger(wire) || wire < 0 || wire > SLOTS) fail(`wire ${wire} does not exist`);
  if (!isBlock(tree, path)) fail(`${path} is not a block`);
  if (c.slots.includes(path)) fail(`${path} is already in the chain`);
  const slots = [...c.slots];
  const links = [...c.links];
  // To the right of the wire: the new block takes slot `wire`.
  if (wire < SLOTS) {
    if (c.fixed[wire]) fail(lockedNotice());
    const end = slots.findIndex((s, i) => i >= wire && !s && !c.fixed[i]);
    if (end >= 0) {
      const pos: number[] = [];
      for (let i = wire; i <= end; i++) if (!c.fixed[i]) pos.push(i);
      for (let k = pos.length - 1; k > 0; k--) {
        slots[pos[k]] = slots[pos[k - 1]];
        if (pos[k] < SLOTS - 1) links[pos[k]] = c.links[pos[k - 1]];
      }
      slots[wire] = path;
      if (wire < SLOTS - 1 && pos.length > 1) links[wire] = DEFAULT_LINK;
      return breakParallel({ ...c, slots, links }, wire);
    }
  }
  // Otherwise the new block takes the slot just before the wire and earlier blocks shift left.
  return shiftedLeft(c, wire, path, slots, links);
}

/** The new block takes the slot just before `wire`; earlier blocks shift left into the nearest free slot, skipping fixed ones. */
function shiftedLeft(c: Chain, wire: number, path: string, slots: string[], links: string[]): Chain {
  const take = wire - 1;
  if (take < 0) fail(t("editor.chain.noFreeSlot"));
  if (c.fixed[take]) fail(lockedNotice());
  let start = -1;
  for (let i = take; i >= 0; i--) if (!slots[i] && !c.fixed[i]) { start = i; break; }
  if (start < 0) fail(t("editor.chain.noFreeSlot"));
  const pos: number[] = [];
  for (let i = start; i <= take; i++) if (!c.fixed[i]) pos.push(i);
  for (let k = 0; k < pos.length - 1; k++) {
    slots[pos[k]] = slots[pos[k + 1]];
    if (pos[k] < SLOTS - 1) links[pos[k]] = c.links[pos[k + 1]] || DEFAULT_LINK;
  }
  slots[pos[pos.length - 1]] = path;
  if (pos[pos.length - 1] < SLOTS - 1) links[pos[pos.length - 1]] = DEFAULT_LINK;
  return breakParallel({ ...c, slots, links }, pos[pos.length - 1]);
}

export const lockedNotice = (): string => t("editor.chain.lockedNotice");

/** Slot indices per line when the chain wraps every `perLine` slots (the last line may be shorter). */
export function chainLines(perLine: number): number[][] {
  const lines: number[][] = [];
  for (let i = 0; i < SLOTS; i += perLine) lines.push(Array.from({ length: Math.min(perLine, SLOTS - i) }, (_, k) => i + k));
  return lines;
}

/** Swap the blocks in slots `a` and `b`. Routing links stay where they are (the layout stays, the blocks trade places). Locked blocks never move. */
export function swapped(c: Chain, a: number, b: number): Chain {
  slotOk(a); slotOk(b);
  if (a === b) fail("pick a different block");
  if (!c.slots[a] || !c.slots[b]) fail("both slots need a block");
  if (c.fixed[a] || c.fixed[b]) fail(lockedNotice());
  const slots = [...c.slots];
  [slots[a], slots[b]] = [slots[b], slots[a]];
  return { ...c, slots };
}

/**
 * Open a new lane for the block in slot `from` next to the block in slot `last`: it is taken out of its
 * place and put in the slot after `last` (later blocks shift along, locked ones stay), with a parallel
 * link between the two. `last` is the last block of its group, so the group grows by one lane.
 */
export function parallelLane(c: Chain, from: number, last: number, tree: Tree): Chain {
  slotOk(from); slotOk(last);
  if (from === last) fail("pick a different block");
  if (!c.slots[from] || !c.slots[last]) fail("both slots need a block");
  if (c.fixed[from]) fail(lockedNotice());
  if (nextOccupied(c, last) === from) return withLink(c, last, true); // already right after it
  const path = c.slots[from];
  const base = removed(c, from);
  try {
    const at = insertedAt(base, last + 1, path, tree);
    const lo = prevOccupied(at, at.slots.indexOf(path));
    if (lo < 0) fail(t("editor.chain.noRoom"));
    return withLink(at, lo, true);
  } catch (e) {
    // The slot after the block is locked or there is no room there (a locked Delay or Reverb cannot move out of the way):
    // put the block just before the group instead and run it in parallel with the group's first block.
    let first = last;
    for (let p = prevOccupied(base, first); p >= 0 && base.links[p] === PARALLEL_LINK; p = prevOccupied(base, first)) first = p;
    if (first === 0) throw e;
    let at: Chain;
    try { at = shiftedLeft(base, first, path, [...base.slots], [...base.links]); } catch { throw e; }
    const s = at.slots.indexOf(path);
    return withLink(at, s, true);
  }
}
