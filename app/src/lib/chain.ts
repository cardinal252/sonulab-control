// Signal chain model: `root\app\router` as 14 slots (mirrors crates/core/src/chain.rs).
// Operations return a NEW chain; nothing here talks to the device.
import type { Tree } from "./model";

export const ROUTER = "root\\app\\router";
export const SLOTS = 14;

/** `links[i]` is the token after slot i ("s" in every capture; unexplained, kept verbatim). The last slot has none (""). */
export interface Chain { slots: string[]; fixed: boolean[]; links: string[] }

export const DEFAULT_LINK = "s";
/** True when a link token is not the usual "s": routing this app does not understand and never edits. */
export const hasSpecialRouting = (c: Chain): boolean => c.links.slice(0, SLOTS - 1).some((l) => l !== DEFAULT_LINK);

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
    (i % 2 === 0 ? slots : links).push(e as string);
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
  return { ...c, slots, links };
}

export function inserted(c: Chain, slot: number, path: string, tree: Tree): Chain {
  slotOk(slot);
  if (c.fixed[slot]) fail("locked slots cannot be changed");
  if (c.slots[slot]) fail("slot is not empty");
  if (!isBlock(tree, path)) fail(`${path} is not a block`);
  if (c.slots.includes(path)) fail(`${path} is already in the chain`);
  const slots = [...c.slots];
  slots[slot] = path;
  return { ...c, slots };
}

export function removed(c: Chain, slot: number): Chain {
  slotOk(slot);
  if (c.fixed[slot]) fail("locked slots cannot be removed");
  if (!c.slots[slot]) fail("slot is already empty");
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
  const known = cur.links.slice(0, SLOTS - 1).filter((l) => l !== DEFAULT_LINK);
  for (const l of next.links.slice(0, SLOTS - 1).filter((l) => l !== DEFAULT_LINK)) {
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
