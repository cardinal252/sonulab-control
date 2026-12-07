// The effect picker: keyboard navigation over the tile grid, type-to-search, chips, titles by position, filtering,
// and which tiles do nothing.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import fx from "../../public/tree.json";
import { store } from "../lib/store.svelte";
import { viewport } from "../lib/viewport.svelte";
import AddEffect from "./AddEffect.svelte";

beforeEach(async () => {
  localStorage.clear();
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(fx))));
  await store.connect("sim");
  store.setEditing(true);
});
afterEach(async () => { cleanup(); await store.disconnect(); vi.restoreAllMocks(); vi.unstubAllGlobals(); localStorage.clear(); });

const mount = (props: Record<string, unknown> = {}) => {
  const onclose = vi.fn();
  render(AddEffect, { slot: 3, onclose, ...props } as never);
  return onclose;
};
const search = () => screen.getByPlaceholderText(/search/i) as HTMLInputElement;
const tiles = () => screen.getAllByTestId("picker-item") as HTMLButtonElement[];
const key = (k: string, init: KeyboardEventInit = {}) => fireEvent.keyDown(window, { key: k, ...init });

describe("picker keyboard", () => {
  it("focuses the search field; Down enters the grid; arrows move by one and by a row; edges clamp", async () => {
    mount();
    expect(document.activeElement).toBe(search());
    await key("ArrowDown");
    expect(document.activeElement).toBe(tiles()[0]);
    await key("ArrowLeft");
    expect(document.activeElement).toBe(tiles()[0]);
    await key("ArrowRight");
    expect(document.activeElement).toBe(tiles()[1]);
    await key("ArrowDown");
    expect(document.activeElement).toBe(tiles()[5]);
    await key("ArrowUp");
    expect(document.activeElement).toBe(tiles()[1]);
    await key("ArrowLeft");
    expect(document.activeElement).toBe(tiles()[0]);
    await key("ArrowRight");
    await key("ArrowUp"); // first row: back to the search field
    expect(document.activeElement).toBe(search());
    await key("ArrowDown");
    tiles()[tiles().length - 1].focus();
    await key("ArrowDown");
    expect(document.activeElement).toBe(tiles()[tiles().length - 1]);
  });
  it("uses two columns on a narrow screen", async () => {
    vi.spyOn(viewport, "narrow", "get").mockReturnValue(true);
    mount();
    await key("ArrowDown");
    await key("ArrowDown");
    expect(document.activeElement).toBe(tiles()[2]);
  });
  it("typing while a tile has focus goes to the search; modifiers and space do not", async () => {
    mount();
    await key("ArrowDown");
    await key(" ");
    expect(document.activeElement).toBe(tiles()[0]);
    await key("c", { ctrlKey: true });
    await key("c", { metaKey: true });
    await key("c", { altKey: true });
    await key("Enter");
    expect(document.activeElement).toBe(tiles()[0]);
    await key("d");
    expect(document.activeElement).toBe(search());
  });
  it("Escape and the close button and the backdrop close it; other keys in the search field do nothing", async () => {
    const onclose = mount();
    await key("a");
    expect(onclose).not.toHaveBeenCalled();
    await key("Escape");
    await fireEvent.click(screen.getByTestId("picker-close"));
    await fireEvent.click(document.querySelector(".backdrop")!);
    expect(onclose).toHaveBeenCalledTimes(3);
  });
});

describe("picker content", () => {
  it("titles say where the block goes", () => {
    const heading = () => document.querySelector("h2")!.textContent;
    cleanup(); mount({ slot: 3 });
    expect(heading()).toBe("Add effect to slot 4");
    cleanup(); mount({ slot: 3, wire: 0 });
    expect(heading()).toBe("Add effect at the start of the chain");
    cleanup(); mount({ slot: 3, wire: 14 });
    expect(heading()).toBe("Add effect at the end of the chain");
    cleanup(); mount({ slot: 3, wire: 5 });
    expect(heading()).toBe("Insert effect after slot 5");
    cleanup(); mount({ slot: 3, replace: true });
    expect(heading()).toBe("Replace effect in slot 4");
    expect(screen.getByRole("dialog").getAttribute("aria-label")).toBe("Replace effect");
  });
  it("filters by search and by chip, and shows an empty message", async () => {
    mount();
    const all = tiles().length;
    await fireEvent.input(search(), { target: { value: "  delay " } });
    expect(tiles().length).toBeGreaterThan(0);
    expect(tiles().length).toBeLessThan(all);
    for (const t of tiles()) expect(t.getAttribute("aria-label")!.toLowerCase()).toContain("delay");
    await fireEvent.input(search(), { target: { value: "zzzz" } });
    expect(screen.getByTestId("picker-empty").textContent).toBe("No effects match.");
    await fireEvent.input(search(), { target: { value: "" } });
    const chips = screen.getAllByTestId("picker-chip");
    expect(chips[0].getAttribute("aria-pressed")).toBe("true");
    await fireEvent.click(chips[1]);
    expect(chips[1].getAttribute("aria-pressed")).toBe("true");
    expect(chips[0].getAttribute("aria-pressed")).toBe("false");
    expect(screen.getAllByTestId("picker-group")).toHaveLength(1);
  });
  it("a tile that is used up is announced and does nothing; an available one adds the block and closes", async () => {
    const onclose = mount({ slot: 0 });
    const add = vi.spyOn(store, "addBlock").mockResolvedValue(true);
    const used = tiles().find((t) => t.getAttribute("aria-disabled") === "true");
    if (used) {
      expect(used.getAttribute("aria-label")).toMatch(/All in use/);
      await fireEvent.click(used);
      expect(add).not.toHaveBeenCalled();
      expect(onclose).not.toHaveBeenCalled();
    }
    const free = tiles().find((t) => t.getAttribute("aria-disabled") === "false")!;
    expect(free.getAttribute("aria-label")).toMatch(/Available \d+ of \d+/);
    await fireEvent.click(free);
    expect(add).toHaveBeenCalledWith(0, expect.anything(), undefined, false);
    expect(onclose).toHaveBeenCalled();
  });
  it("replace mode offers no templates tab", () => {
    store.setDevMode(true);
    mount({ replace: true });
    expect(screen.getAllByTestId("picker-chip").map((c) => c.textContent)).not.toContain("Templates");
    store.setDevMode(false);
  });
});
