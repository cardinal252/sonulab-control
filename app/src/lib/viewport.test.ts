import { afterEach, describe, expect, it, vi } from "vitest";

type Listener = (e: { matches: boolean }) => void;
function fakeMatchMedia(initial: Record<string, boolean>, withListeners = true) {
  const lists = new Map<string, Listener>();
  const mm = vi.fn((q: string) => ({
    matches: initial[q] ?? false,
    ...(withListeners ? { addEventListener: (_: string, l: Listener) => lists.set(q, l) } : {}),
  }));
  return { mm, fire: (q: string, matches: boolean) => lists.get(q)!({ matches }) };
}
const NARROW = "(max-width: 899px)", WIDE = "(min-width: 1200px)";

async function load() {
  vi.resetModules();
  return (await import("./viewport.svelte")).viewport;
}
afterEach(() => vi.unstubAllGlobals());

describe("viewport", () => {
  it("reads the initial tier and follows media query changes", async () => {
    const f = fakeMatchMedia({ [NARROW]: true });
    vi.stubGlobal("matchMedia", f.mm);
    const v = await load();
    expect(v.narrow).toBe(true);
    expect(v.wide).toBe(false);
    f.fire(NARROW, false);
    f.fire(WIDE, true);
    expect(v.narrow).toBe(false);
    expect(v.wide).toBe(true);
  });

  it("stays at defaults without matchMedia", async () => {
    vi.stubGlobal("matchMedia", undefined);
    const v = await load();
    expect([v.narrow, v.wide]).toEqual([false, false]);
  });

  it("tolerates media lists without addEventListener", async () => {
    vi.stubGlobal("matchMedia", fakeMatchMedia({ [WIDE]: true }, false).mm);
    const v = await load();
    expect(v.wide).toBe(true);
  });

  it("stays at defaults without a window", async () => {
    vi.stubGlobal("window", undefined);
    const v = await load();
    expect([v.narrow, v.wide]).toEqual([false, false]);
  });
});
