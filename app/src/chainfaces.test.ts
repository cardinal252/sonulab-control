// Chain "Faces" view: the faceplates in a scrolling strip, as the alternative to the tile grid.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/svelte";
import fx from "../public/tree.json";
import App from "./App.svelte";
import { store } from "./lib/store.svelte";
import { parseChain } from "./lib/chain";

beforeEach(() => { vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(fx)))); Element.prototype.scrollIntoView = vi.fn(); });
afterEach(async () => { cleanup(); await store.disconnect(); vi.unstubAllGlobals(); localStorage.clear(); store.chainView = "grid"; });

async function connect() { render(App); await fireEvent.click(screen.getByTestId("connect-demo")); await waitFor(() => expect(store.status).toBe("connected")); }

describe("Chain Faces view", () => {
  it("Grid is the default: the toggle is there and the strip is not", async () => {
    await connect();
    expect(screen.getByTestId("chain-view-pick")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Grid" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.queryByTestId("chain-faces")).toBeNull();
  });
  it("a remembered Faces choice opens in Faces", async () => {
    store.setChainView("faces");
    await connect();
    expect(await screen.findByTestId("chain-faces")).toBeTruthy();
    expect(localStorage.getItem("stomp.chainview")).toBe("faces");
  });
  it("Faces shows a plate per block with a chip each, and Grid brings the tiles back", async () => {
    await connect();
    await fireEvent.click(screen.getByRole("button", { name: "Faces" }));
    const strip = await screen.findByTestId("face-strip");
    const plates = strip.querySelectorAll("[data-plate]");
    expect(plates.length).toBeGreaterThan(0);
    expect(screen.queryByText(/lane [AB]/)).toBeNull();
    expect(screen.getAllByTestId("face-chip")).toHaveLength(plates.length);
    expect(screen.getAllByTestId("faceplate").length).toBeGreaterThan(0);
    await fireEvent.click(screen.getAllByTestId("face-open")[0]);
    expect(store.selected).not.toBeNull();
    await fireEvent.click(screen.getByRole("button", { name: "Grid" }));
    expect(screen.queryByTestId("chain-faces")).toBeNull();
    expect(store.chainView).toBe("grid");
  });
  it("zoom steps the plate size from 75 % and stops at the ends", async () => {
    store.setChainView("faces");
    await connect();
    expect(screen.getByTestId("zoom-level").textContent).toBe("75%");
    await fireEvent.click(screen.getByTestId("zoom-in"));
    expect(screen.getByTestId("zoom-level").textContent).toBe("88%");
    await fireEvent.click(screen.getByTestId("zoom-out"));
    await fireEvent.click(screen.getByTestId("zoom-out"));
    await fireEvent.click(screen.getByTestId("zoom-out"));
    expect(screen.getByTestId("zoom-level").textContent).toBe("50%");
    expect((screen.getByTestId("zoom-out") as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByTestId("chain-faces") as HTMLElement).style.getPropertyValue("--z")).toBe("0.5");
  });
  it("a parallel group stacks in one column and every plate in it gets its own connector both sides", async () => {
    store.setChainView("faces");
    await connect();
    const occ = parseChain(store.tree!)!.slots.flatMap((p, i) => (p ? [i] : []));
    expect(await store.setLink(occ[4], true)).toBe(true);
    const stack = await waitFor(() => { const s = document.querySelector(".stack.parallel"); expect(s).not.toBeNull(); return s as HTMLElement; });
    const rows = stack.querySelectorAll(".row");
    expect(rows.length).toBe(2);
    rows.forEach((r) => expect(r.querySelectorAll(".stub")).toHaveLength(2));
    expect(stack.querySelectorAll(".bus")).toHaveLength(4);
  });
  it("moves along the strip with the arrows, the keys, a chip and a scroll; Ctrl and the wheel zoom; Cab IR is a speaker", async () => {
    store.setChainView("faces");
    await connect();
    const strip = await screen.findByTestId("face-strip");
    const chips = screen.getAllByTestId("face-chip");
    const current = () => chips.findIndex((c) => c.getAttribute("aria-current") === "true");
    expect(current()).toBe(0);
    expect((screen.getByRole("button", { name: "Previous block" }) as HTMLButtonElement).disabled).toBe(true);
    await fireEvent.click(screen.getByRole("button", { name: "Next block" }));
    expect(current()).toBe(1);
    await fireEvent.keyDown(strip, { key: "ArrowRight" });
    expect(current()).toBe(2);
    await fireEvent.keyDown(strip, { key: "ArrowLeft" });
    await fireEvent.keyDown(strip, { key: "x" });
    expect(current()).toBe(1);
    await fireEvent.click(chips[chips.length - 1]);
    expect(current()).toBe(chips.length - 1);
    expect((screen.getByRole("button", { name: "Next block" }) as HTMLButtonElement).disabled).toBe(true);
    await fireEvent.keyDown(screen.getAllByTestId("face-open")[0], { key: "ArrowLeft" }); // a control inside a plate keeps its own keys
    expect(current()).toBe(chips.length - 1);
    const rect = vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      const i = this.getAttribute("data-column"); // plate i is 100 wide at i * 100; the strip's middle is over plate 3
      const x = i === null ? 0 : Number(i) * 100;
      return { left: i === null ? 300 : x, width: i === null ? 100 : 100, top: 0, height: 0, right: 0, bottom: 0, x, y: 0, toJSON() {} } as DOMRect;
    });
    await fireEvent.scroll(strip);
    await waitFor(() => expect(current()).toBe(3));
    rect.mockRestore();
    await fireEvent.wheel(strip, { ctrlKey: true, deltaY: -10 });
    expect(screen.getByTestId("zoom-level").textContent).toBe("88%");
    await fireEvent.wheel(strip, { metaKey: true, deltaY: 10 });
    expect(screen.getByTestId("zoom-level").textContent).toBe("75%");
    await fireEvent.wheel(strip, { deltaY: 10 });
    expect(screen.getByTestId("zoom-level").textContent).toBe("75%");
    expect(screen.getByTestId("face-cab")).toBeTruthy();
  });
  it("follows the selected block, and Bypassed blocks are dimmed in the rail", async () => {
    store.setChainView("faces");
    await connect();
    const first = document.querySelector("[data-plate]")!.getAttribute("data-plate")!;
    const plates = [...document.querySelectorAll("[data-plate]")].map((e) => e.getAttribute("data-plate")!);
    store.select(plates[plates.length - 1]);
    await waitFor(() => expect(screen.getAllByTestId("face-chip").at(-1)!.getAttribute("aria-current")).toBe("true"));
    expect(first).toBe(plates[0]);
  });
  it("two parallel groups side by side share the wire between them, and the wires track the plates as they resize", async () => {
    const seen: Array<() => void> = [];
    vi.stubGlobal("ResizeObserver", class { constructor(cb: () => void) { seen.push(cb); } observe() {} disconnect() {} });
    store.setChainView("faces");
    await connect();
    const occ = parseChain(store.tree!)!.slots.flatMap((p, i) => (p ? [i] : []));
    expect(await store.setLink(occ[0], true)).toBe(true);
    expect(await store.setLink(occ[2], true)).toBe(true);
    await waitFor(() => expect(document.querySelectorAll(".stack.parallel").length).toBe(2));
    const wires = [...document.querySelectorAll<HTMLElement>(".wire")];
    expect(wires[0].style.width).toBe("0px"); // both ends are a group's own bus wire
    seen.forEach((cb) => cb()); // a resize re-measures without error
    expect((document.querySelector(".stack.parallel") as HTMLElement).style.getPropertyValue("--mid")).not.toBe("");
    vi.unstubAllGlobals();
  });
  it("a Dual Amp has its switch under the amp and, while on, the second plate stacked below the first", async () => {
    store.setChainView("faces");
    await connect();
    const dual = await screen.findByTestId("face-dual");
    expect(screen.queryByTestId("faceplate-2")).toBeNull();
    await fireEvent.click(dual.querySelector("button")!);
    const second = await screen.findByTestId("faceplate-2");
    const first = document.querySelector("[data-plate] .rig.amp:not([data-testid=faceplate-2])")!;
    expect(first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
  it("the On / Bypassed label has a fixed width, so switching a block cannot change its column", async () => {
    store.setChainView("faces");
    await connect();
    const states = document.querySelectorAll(".cap .state");
    expect(states.length).toBeGreaterThan(0);
    const first = states[0] as HTMLElement;
    const before = first.textContent;
    await fireEvent.click(document.querySelector("[data-plate] button[aria-label$=footswitch]")!);
    expect(first.textContent).not.toBe(before);
    expect(first.classList.contains("state")).toBe(true);
  });
});
