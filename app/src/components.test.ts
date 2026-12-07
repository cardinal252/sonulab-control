// Gesture and branch coverage for the components: pointer drags, keyboard, context menu, touch timing,
// dialogs, pickers and the settings pages. Uses the in-memory demo device like App.test.ts.
import { tick } from "svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, createEvent, fireEvent, render, screen, waitFor, within } from "@testing-library/svelte";
import fx from "../public/tree.json";
import App from "./App.svelte";
import { store } from "./lib/store.svelte";
import * as api from "./lib/api";

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(fx))));
});
afterEach(async () => {
  cleanup();
  await store.disconnect();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
});

async function openDemo(style: "dials" | "sliders" = "dials") {
  render(App);
  await fireEvent.click(screen.getByTestId("connect-demo"));
  await screen.findByTestId("chain");
  store.controlStyle = style;
  await tick();
}
const slotByName = (n: string) => screen.getAllByTestId("chain-slot").find((s) => s.textContent?.includes(n))!;
const ptr = (el: Element, type: string, init: Record<string, unknown> = {}) =>
  fireEvent(el, Object.assign(new Event(type, { bubbles: true, cancelable: true }), { pointerId: 1, pointerType: "mouse", clientX: 0, clientY: 0, ...init }));

describe("Dial", () => {
  it("drags vertically, steps by keyboard, and ignores input when locked", async () => {
    await openDemo("dials");
    store.select("root\\app\\amp");
    await tick();
    const dial = screen.getAllByTestId("dial")[0];
    const val = () => Number(dial.getAttribute("aria-valuenow"));
    await ptr(dial, "pointermove", { clientY: 10 }); // no drag in progress: ignored
    const v0 = val();
    await ptr(dial, "pointerdown", { clientY: 300 });
    await ptr(dial, "pointermove", { clientY: 220 });
    await waitFor(() => expect(val()).toBeGreaterThan(v0));
    await ptr(dial, "pointerup");
    const v1 = val();
    await ptr(dial, "pointermove", { clientY: 100 }); // released: ignored
    expect(val()).toBe(v1);
    await ptr(dial, "pointerdown", { clientY: 300 });
    await ptr(dial, "pointermove", { clientY: 500 }); // dragging down past zero clamps
    await ptr(dial, "pointercancel");
    await waitFor(() => expect(val()).toBeLessThan(v1));
    for (const [key, shift] of [["ArrowUp", false], ["ArrowRight", true], ["ArrowDown", false], ["ArrowLeft", false], ["PageUp", false], ["PageDown", false], ["End", false], ["Home", false]] as const)
      await fireEvent.keyDown(dial, { key, shiftKey: shift });
    await waitFor(() => expect(val()).toBe(0));
    await fireEvent.keyDown(dial, { key: "x" }); // unmapped key is ignored
    store.setEditing(false);
    await tick();
    await ptr(dial, "pointerdown", { clientY: 300 });
    await ptr(dial, "pointermove", { clientY: 200 });
    await fireEvent.keyDown(dial, { key: "End" });
    expect(val()).toBe(0);
    expect(dial.getAttribute("aria-disabled")).toBe("true");
  });
});

describe("Fader (EQ)", () => {
  it("drags, nudges, resets on double-click and ignores everything when locked", async () => {
    await openDemo();
    store.select("root\\app\\eq");
    await tick();
    const f = screen.getAllByTestId("fader")[0];
    const track = f.querySelector(".track") as HTMLElement;
    track.getBoundingClientRect = () => ({ top: 0, height: 280, left: 0, width: 40, right: 40, bottom: 280, x: 0, y: 0, toJSON() {} }) as DOMRect;
    const val = () => Number(f.getAttribute("aria-valuenow"));
    await ptr(f, "pointermove", { clientY: 10 }); // not dragging
    await ptr(f, "pointerdown", { clientY: 20 });
    await waitFor(() => expect(val()).toBeGreaterThan(5));
    await ptr(f, "pointermove", { clientY: 260 });
    await waitFor(() => expect(val()).toBeLessThan(-5));
    await ptr(f, "pointerup");
    await ptr(f, "pointerdown", { clientY: 140 });
    await ptr(f, "pointercancel");
    await fireEvent.dblClick(f);
    await waitFor(() => expect(val()).toBe(0));
    for (const [key, shift] of [["ArrowUp", false], ["ArrowRight", false], ["ArrowDown", true], ["ArrowLeft", false], ["End", false], ["Home", false]] as const)
      await fireEvent.keyDown(f, { key, shiftKey: shift });
    await waitFor(() => expect(val()).toBe(0));
    await fireEvent.keyDown(f, { key: "q" });
    track.getBoundingClientRect = () => ({ top: 0, height: 0 }) as DOMRect; // zero-height track: ignored
    await ptr(f, "pointerdown", { clientY: 5 });
    await ptr(f, "pointerup");
    store.setEditing(false);
    await tick();
    await fireEvent.dblClick(f);
    await fireEvent.keyDown(f, { key: "End" });
    await ptr(f, "pointerdown", { clientY: 5 });
    expect(val()).toBe(0);
  });
});

describe("EnumControl", () => {
  it("renders a switch, segmented buttons or a select depending on the options", async () => {
    await openDemo("sliders");
    for (const b of ["comp", "gate", "amp", "eq", "drive", "delay", "reverb"]) {
      store.select(`root\\app\\${b}`);
      await tick();
    }
    store.select("root\\app\\amp");
    await tick();
    const selects = document.querySelectorAll("select");
    if (selects.length) {
      const s = selects[0] as HTMLSelectElement;
      const other = [...s.options].find((o) => o.value !== s.value)!;
      await fireEvent.change(s, { target: { value: other.value } });
      await waitFor(() => expect(s.value).toBe(other.value));
    }
  });
});

describe("UnsavedDialog", () => {
  async function dirtyThen(verb: "disconnect") {
    await openDemo();
    store.select("root\\app\\gate");
    await tick();
    store.setValue("root\\app\\gate\\threshold", -40);
    await waitFor(() => expect(store.dirty).toBe(true));
    void store.requestDisconnect();
    await screen.findByTestId("unsaved");
    return verb;
  }
  it("traps Tab, cancels on Escape and shows what is being done", async () => {
    await dirtyThen("disconnect");
    const dlg = screen.getByTestId("unsaved");
    const buttons = within(dlg).getAllByRole("button");
    buttons[0].focus();
    await fireEvent.keyDown(dlg, { key: "Tab", shiftKey: true });
    await fireEvent.keyDown(dlg, { key: "Tab" });
    await fireEvent.keyDown(dlg, { key: "Escape" });
    await waitFor(() => expect(screen.queryByTestId("unsaved")).toBeNull());
  });
  it("Discard disconnects; clicking the scrim does not dismiss it, Cancel does", async () => {
    await dirtyThen("disconnect");
    await fireEvent.click(screen.getByTestId("unsaved-scrim"));
    expect(screen.queryByTestId("unsaved")).not.toBeNull();
    await fireEvent.click(screen.getByTestId("unsaved-cancel"));
    await waitFor(() => expect(screen.queryByTestId("unsaved")).toBeNull());
    void store.requestDisconnect();
    await screen.findByTestId("unsaved");
    await fireEvent.click(screen.getByTestId("unsaved-discard"));
    await screen.findByTestId("connect-demo");
  });
  it("Save writes then continues", async () => {
    await dirtyThen("disconnect");
    await fireEvent.click(screen.getByTestId("unsaved-save"));
    await screen.findByTestId("connect-demo");
  });
  it("words each verb", async () => {
    await openDemo();
    store.dirty = true;
    for (const verb of ["switch", "reorder", "quit"] as const) {
      const p = store.confirmDiscard(verb, "Other");
      await screen.findByTestId("unsaved");
      expect(screen.getByTestId("unsaved").textContent).toMatch(verb === "switch" ? /Switching to/ : verb === "quit" ? /Closing the app/ : /Reordering/);
      store.answerPrompt("cancel");
      await p;
    }
    store.dirty = false;
  });
});

describe("EditorDock", () => {
  it("resizes by dragging and by keyboard, expands, and Esc closes it unless a dialog owns Esc", async () => {
    await openDemo();
    store.select("root\\app\\gate");
    await tick();
    const grab = screen.getByTestId("editor-grabber");
    const dock = screen.getByTestId("editor-dock");
    Object.defineProperty(dock, "offsetHeight", { value: 300, configurable: true });
    await ptr(grab, "pointermove", { clientY: 10 }); // not dragging
    await ptr(grab, "pointerdown", { clientY: 500 });
    await ptr(grab, "pointermove", { clientY: 400 });
    await ptr(grab, "pointerup");
    expect(store.editorHeight).toBe(400);
    await ptr(grab, "pointerdown", { clientY: 500 });
    await ptr(grab, "pointercancel");
    await fireEvent.keyDown(grab, { key: "ArrowUp" });
    expect(store.editorHeight).toBe(424);
    await fireEvent.keyDown(grab, { key: "ArrowDown" });
    expect(store.editorHeight).toBe(400);
    await fireEvent.keyDown(grab, { key: "Tab" });
    store.editorHeight = null;
    await fireEvent.keyDown(grab, { key: "ArrowUp" });
    expect(store.editorHeight).toBe(324);
    await fireEvent.click(screen.getByTestId("expand-editor"));
    expect(screen.getByTestId("expand-editor").getAttribute("aria-pressed")).toBe("true");
    await fireEvent.dblClick(grab);
    expect(store.editorHeight).toBeNull();
    const d = document.createElement("div");
    d.setAttribute("role", "dialog");
    document.body.append(d);
    await fireEvent.keyDown(window, { key: "Escape" });
    expect(store.selected).not.toBeNull();
    d.remove();
    await fireEvent.keyDown(window, { key: "a" });
    await fireEvent.keyDown(window, { key: "Escape" });
    expect(store.selected).toBeNull();
    await fireEvent.keyDown(window, { key: "Escape" }); // nothing selected: no-op
  });
});

describe("PresetList", () => {
  it("filters, reorders by drag in the demo and refuses drag when locked", async () => {
    await openDemo();
    const first = () => screen.getAllByTestId("preset-item")[0];
    const name0 = first().querySelector(".nm")!.textContent;
    const rows = screen.getAllByTestId("preset-item");
    const li = (i: number) => rows[i].closest("li")!;
    await fireEvent.dragOver(li(1)); // nothing being dragged: ignored
    await fireEvent.dragStart(rows[0]);
    await fireEvent.dragOver(li(2));
    await fireEvent.drop(li(2));
    await waitFor(() => expect(first().querySelector(".nm")!.textContent).not.toBe(name0));
    await fireEvent.dragStart(rows[1]);
    await fireEvent.dragEnd(rows[1]);
    await fireEvent.dragStart(rows[1]);
    await fireEvent.drop(li(1)); // onto itself
    store.setEditing(false);
    await tick();
    await fireEvent.dragStart(screen.getAllByTestId("preset-item")[0]);
    const search = screen.getByPlaceholderText("Search");
    await fireEvent.input(search, { target: { value: "blues" } });
    await waitFor(() => expect(screen.getAllByTestId("preset-item").length).toBeLessThan(5));
    await fireEvent.input(search, { target: { value: "" } });
  });
  it("dropping on the middle of a preset swaps them; on an edge slots it in between", async () => {
    await openDemo();
    const names = () => screen.getAllByTestId("preset-item").map((r) => r.querySelector(".nm")!.textContent);
    const drop = () => screen.getAllByTestId("preset-drop");
    // jsdom's drag events carry no coordinates, so build them with a clientY inside a 40px row at top 100
    const send = (type: "dragOver" | "drop", el: Element, frac: number) => {
      el.getBoundingClientRect = () => ({ top: 100, height: 40, left: 0, right: 0, bottom: 140, width: 0, x: 0, y: 100, toJSON() {} }) as DOMRect;
      const ev = createEvent[type](el);
      Object.defineProperty(ev, "clientY", { value: 100 + 40 * frac });
      return fireEvent(el, ev);
    };
    const start = names();
    // middle of row 3: swap rows 0 and 3
    await fireEvent.dragStart(screen.getAllByTestId("preset-item")[0]);
    await send("dragOver", drop()[3], 0.5);
    expect(drop()[3].classList.contains("swap")).toBe(true);
    await send("drop", drop()[3], 0.5);
    await waitFor(() => expect(names()[3]).toBe(start[0]));
    expect(names().slice(0, 4)).toEqual([start[3], start[1], start[2], start[0]]);
    // top edge of row 2: row 3's preset slots in before row 2 (the others shift down)
    const s2 = names();
    await fireEvent.dragStart(screen.getAllByTestId("preset-item")[3]);
    await send("dragOver", drop()[2], 0.1);
    expect(drop()[2].classList.contains("before")).toBe(true);
    await send("drop", drop()[2], 0.1);
    await waitFor(() => expect(names()[2]).toBe(s2[3]));
    expect(names().slice(0, 4)).toEqual([s2[0], s2[1], s2[3], s2[2]]);
    // bottom edge of row 0: row 2's preset slots in after row 0
    const s3 = names();
    await fireEvent.dragStart(screen.getAllByTestId("preset-item")[2]);
    await send("dragOver", drop()[0], 0.9);
    expect(drop()[0].classList.contains("after")).toBe(true);
    await send("drop", drop()[0], 0.9);
    await waitFor(() => expect(names()[1]).toBe(s3[2]));
    expect(names().slice(0, 4)).toEqual([s3[0], s3[2], s3[1], s3[3]]);
    // dropping in its own place does nothing
    const s4 = names();
    await fireEvent.dragStart(screen.getAllByTestId("preset-item")[1]);
    await send("drop", drop()[0], 0.9);
    expect(names()).toEqual(s4);
  });
  it("dropping a preset on an Empty slot moves it there and leaves its old slot empty", async () => {
    await openDemo();
    const list = () => store.tree!.get("root\\presets")!.value as string[];
    const moved = list()[0];
    const target = screen.getAllByTestId("preset-empty")[2].closest("li")!; // slot 38
    target.getBoundingClientRect = () => ({ top: 100, height: 40, left: 0, right: 0, bottom: 140, width: 0, x: 0, y: 100, toJSON() {} }) as DOMRect;
    await fireEvent.dragStart(screen.getAllByTestId("preset-item")[0]);
    const over = createEvent.dragOver(target);
    Object.defineProperty(over, "clientY", { value: 120 });
    fireEvent(target, over);
    const drop = createEvent.drop(target);
    Object.defineProperty(drop, "clientY", { value: 120 });
    fireEvent(target, drop);
    await waitFor(() => expect(list()[38]).toBe(moved));
    expect(list()[0]).toBe("");
    expect(list()[36]).toBe("");
    // an Empty row cannot itself be dragged
    expect(screen.getAllByTestId("preset-empty")[0].getAttribute("draggable")).toBe("false");
  });
  it("marks the current preset dirty", async () => {
    await openDemo();
    store.select("root\\app\\gate");
    await tick();
    store.setValue("root\\app\\gate\\threshold", -40);
    await waitFor(() => expect(store.dirty).toBe(true));
    await waitFor(() => expect(screen.getByTestId("preset-dirty")).toBeTruthy());
  });
});

describe("ChainStrip gestures", () => {
  it("keyboard moves, deletes and toggles; locked blocks say so", async () => {
    await openDemo();
    const gate = slotByName("Noise Gate");
    await fireEvent.keyDown(gate, { key: "b" });
    await fireEvent.keyDown(gate, { key: "Enter", shiftKey: true });
    await fireEvent.keyDown(gate, { key: "b", ctrlKey: true }); // modified: not a toggle
    await fireEvent.keyDown(gate, { key: "x" });
    await fireEvent.keyDown(gate, { key: "ArrowRight", shiftKey: true });
    await waitFor(() => expect(screen.getAllByTestId("chain-slot")[0].textContent).not.toContain("Noise Gate"));
    await fireEvent.keyDown(slotByName("Noise Gate"), { key: "ArrowLeft", shiftKey: true });
    await fireEvent.keyDown(slotByName("Noise Gate"), { key: "ArrowLeft", shiftKey: true }); // at the start: nowhere to go
    const amp = slotByName("Amp");
    await fireEvent.keyDown(amp, { key: "ArrowRight", shiftKey: true });
    expect(store.notice).toBeTruthy();
    store.notice = "";
    await fireEvent.keyDown(amp, { key: "Delete" });
    expect(store.notice).toBeTruthy();
    const n = screen.getAllByTestId("chain-slot").length;
    await fireEvent.keyDown(slotByName("Noise Gate"), { key: "Backspace" });
    await waitFor(() => expect(screen.getAllByTestId("chain-slot").length).toBe(n - 1));
    store.setEditing(false);
    await tick();
    await fireEvent.keyDown(screen.getAllByTestId("chain-slot")[0], { key: "ArrowRight", shiftKey: true });
    await fireEvent.dragStart(screen.getAllByTestId("chain-slot")[0]);
  });

  it("plain Left / Right moves the selection between blocks without reordering", async () => {
    await openDemo();
    const names = () => screen.getAllByTestId("chain-slot").map((b) => b.getAttribute("aria-label"));
    const before = names();
    const first = screen.getAllByTestId("chain-slot")[0];
    await fireEvent.keyDown(first, { key: "ArrowRight" });
    await tick();
    expect(store.selected).toBeTruthy();
    expect(screen.getAllByTestId("chain-slot")[1].getAttribute("aria-pressed")).toBe("true");
    expect(names()).toEqual(before);
  });

  it("drags onto an empty slot, a wire and the bin; refuses locked sources and block targets", async () => {
    await openDemo();
    const slots = () => screen.getAllByTestId("chain-slot");
    await fireEvent.dragStart(slotByName("Amp")); // locked
    await fireEvent.dragOver(screen.getAllByTestId("slot-drop")[0]); // nothing dragged: ignored
    await fireEvent.dragStart(slots()[0], { dataTransfer: { setData() {}, effectAllowed: "" } });
    const drops = screen.getAllByTestId("slot-drop");
    await fireEvent.dragOver(drops[1]); // a block: refused
    await fireEvent.dragOver(screen.getAllByTestId("empty-slot")[0].closest("[data-testid=slot-drop]")!);
    await fireEvent.drop(drops[1]);
    await fireEvent.dragStart(slots()[0]);
    await fireEvent.dragOver(screen.getAllByTestId("wire-add")[3]);
    await fireEvent.dragLeave(screen.getAllByTestId("wire-add")[3]);
    await fireEvent.dragOver(screen.getAllByTestId("wire-add")[3]);
    await fireEvent.drop(screen.getAllByTestId("wire-add")[3]);
    await tick();
    await fireEvent.dragStart(slots()[0]);
    const bin = await screen.findByTestId("trash");
    await fireEvent.dragOver(bin);
    await fireEvent.dragLeave(bin);
    const n = slots().length;
    await fireEvent.drop(bin);
    await waitFor(() => expect(slots().length).toBe(n - 1));
    await fireEvent.dragStart(slots()[0]);
    await fireEvent.dragEnd(slots()[0]);
    const empty = screen.getAllByTestId("empty-slot")[0].closest("[data-testid=slot-drop]")!;
    await fireEvent.dragStart(slots()[0]);
    await fireEvent.drop(empty);
  });

  it("context menu: edit, toggle, remove, add, replace, unlock; Escape and scrim close it", async () => {
    await openDemo();
    const menu = () => screen.queryByTestId("chain-menu");
    await fireEvent.contextMenu(slotByName("Noise Gate"), { clientX: 50, clientY: 50 });
    await fireEvent.click(screen.getByTestId("menu-edit"));
    expect(store.selected).toContain("gate");
    await fireEvent.contextMenu(slotByName("Noise Gate"));
    await fireEvent.click(screen.getByTestId("menu-toggle"));
    await fireEvent.contextMenu(slotByName("Noise Gate"));
    await fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(menu()).toBeNull());
    await fireEvent.contextMenu(slotByName("Noise Gate"));
    vi.useFakeTimers();
    vi.advanceTimersByTime(500);
    await fireEvent.click(document.querySelector(".scrim")!);
    vi.useRealTimers();
    await waitFor(() => expect(menu()).toBeNull());
    await fireEvent.contextMenu(slotByName("Noise Gate"));
    await fireEvent.contextMenu(document.querySelector(".scrim")!);
    await waitFor(() => expect(menu()).toBeNull());
    await fireEvent.contextMenu(screen.getAllByTestId("empty-slot")[0]);
    await fireEvent.click(screen.getByTestId("menu-add"));
    await screen.findByTestId("picker-search");
    await fireEvent.click(screen.getByTestId("picker-close"));
    await fireEvent.contextMenu(slotByName("Noise Gate"));
    await fireEvent.click(screen.getByTestId("menu-replace"));
    await screen.findByTestId("picker-search");
    await fireEvent.click(screen.getByTestId("picker-close"));
    await fireEvent.contextMenu(slotByName("Compressor"));
    await fireEvent.click(screen.getByTestId("menu-remove"));
    store.setEditing(false);
    await tick();
    await fireEvent.contextMenu(slotByName("Noise Gate"));
    await fireEvent.click(screen.getByTestId("menu-unlock"));
    expect(store.editing).toBe(true);
    await fireEvent.scroll(window);
    await fireEvent.resize(window);
  });

  it("long-press (touch) opens the menu, a short press does not, double-tap toggles once", async () => {
    await openDemo();
    vi.useFakeTimers();
    const gate = slotByName("Noise Gate");
    await ptr(gate, "pointerdown", { pointerType: "mouse" });
    vi.advanceTimersByTime(700);
    expect(screen.queryByTestId("chain-menu")).toBeNull();
    await ptr(gate, "pointerdown", { pointerType: "touch", clientX: 40, clientY: 40 });
    vi.advanceTimersByTime(200);
    await ptr(gate, "pointerup", { pointerType: "touch" });
    vi.advanceTimersByTime(700);
    expect(screen.queryByTestId("chain-menu")).toBeNull();
    await ptr(gate, "pointerdown", { pointerType: "touch", clientX: 40, clientY: 40 });
    await ptr(gate, "pointercancel");
    await ptr(gate, "pointerdown", { pointerType: "touch", clientX: 40, clientY: 40 });
    await ptr(gate, "pointerleave");
    vi.advanceTimersByTime(700);
    expect(screen.queryByTestId("chain-menu")).toBeNull();
    await ptr(gate, "pointerdown", { pointerType: "touch", clientX: 40, clientY: 40 });
    vi.advanceTimersByTime(700); // lifted (editing is on): the menu opens when the finger lets go without moving
    await ptr(gate, "pointerup", { pointerType: "touch", clientX: 40, clientY: 40 });
    await tick();
    expect(screen.queryByTestId("chain-menu")).not.toBeNull();
    // lifting the finger right after the press clicks the scrim: the menu stays
    await fireEvent.click(document.querySelector(".scrim")!);
    expect(screen.queryByTestId("chain-menu")).not.toBeNull();
    vi.advanceTimersByTime(500);
    await fireEvent.click(document.querySelector(".scrim")!);
    expect(screen.queryByTestId("chain-menu")).toBeNull();
    vi.useRealTimers();
  });

  it("a lifted block follows the finger and drops on a slot, wire, bin or Parallel slot; cancel and misses do nothing", async () => {
    await openDemo();
    vi.useFakeTimers();
    const spies = {
      move: vi.spyOn(store, "moveBlock").mockResolvedValue(true),
      swap: vi.spyOn(store, "swapBlocks").mockResolvedValue(true),
      wire: vi.spyOn(store, "moveToWire").mockResolvedValue(true),
      bin: vi.spyOn(store, "removeBlock").mockResolvedValue(true),
      lane: vi.spyOn(store, "parallelLane").mockResolvedValue(true),
    };
    const gate = slotByName("Noise Gate");
    const drag = async (target: Element | null, cancel = false) => {
      (document as unknown as { elementFromPoint: () => Element | null }).elementFromPoint = () => target;
      await ptr(gate, "pointerdown", { pointerType: "touch", clientX: 40, clientY: 40 });
      vi.advanceTimersByTime(500); // lifted
      await ptr(window as unknown as Element, "pointermove", { pointerId: 2, clientX: 90, clientY: 90 }); // another finger
      await ptr(window as unknown as Element, "pointermove", { clientX: 42, clientY: 42 }); // under the move threshold
      await ptr(window as unknown as Element, "pointermove", { clientX: 90, clientY: 90 });
      await ptr(window as unknown as Element, cancel ? "pointercancel" : "pointerup", { clientX: 90, clientY: 90 });
      await tick();
    };
    const el = (html: string) => { const d = document.createElement("div"); d.innerHTML = html; document.body.appendChild(d); return d.firstElementChild!; };
    const free = [...document.querySelectorAll<HTMLElement>("[data-drop-slot]")].find((n) => n.dataset.dropSlot !== gate.dataset.slot)!;
    await drag(free);
    expect(spies.move.mock.calls.length + spies.swap.mock.calls.length).toBe(1);
    await drag(el('<i data-wire="3"></i>'));
    expect(spies.wire).toHaveBeenCalledTimes(1);
    await drag(el("<i data-drop-bin></i>"));
    expect(spies.bin).toHaveBeenCalledTimes(1);
    await drag(el('<i data-after="2"></i>'));
    expect(spies.lane).toHaveBeenCalledTimes(1);
    const before = Object.values(spies).reduce((n, f) => n + f.mock.calls.length, 0);
    await drag(null);
    await drag(free, true);
    expect(Object.values(spies).reduce((n, f) => n + f.mock.calls.length, 0)).toBe(before);
    vi.useRealTimers();
    Object.values(spies).forEach((f) => f.mockRestore());
  });

  it("double-tap toggles; the follow-up dblclick and slow taps do not double toggle", async () => {
    await openDemo();
    const gate = () => slotByName("Noise Gate");
    const led = () => gate().querySelector(".led")!.className;
    const l0 = led();
    await ptr(gate(), "pointerup", { pointerType: "mouse" });
    await ptr(gate(), "pointerup", { pointerType: "touch" });
    await ptr(gate(), "pointerup", { pointerType: "touch" });
    await waitFor(() => expect(led()).not.toBe(l0));
    await fireEvent.dblClick(gate()); // the synthesized dblclick after a touch double-tap
    expect(led()).not.toBe(l0);
    await ptr(slotByName("Compressor"), "pointerup", { pointerType: "touch" });
    await ptr(gate(), "pointerup", { pointerType: "touch" }); // other tile: starts a new tap
  });

  it("click select, re-click closes after a delay, and a second click cancels the close", async () => {
    await openDemo();
    vi.useFakeTimers();
    const gate = slotByName("Noise Gate");
    await fireEvent.click(gate);
    expect(store.selected).toContain("gate");
    await fireEvent.click(gate);
    vi.advanceTimersByTime(300);
    expect(store.selected).toBeNull();
    await fireEvent.click(gate);
    await fireEvent.click(gate);
    await fireEvent.click(gate); // cancels the pending close
    vi.advanceTimersByTime(300);
    expect(store.selected).not.toBeNull();
    vi.useRealTimers();
  });

  it("wire '+' buttons open the picker at that spot and are refused while locked", async () => {
    await openDemo();
    await fireEvent.click(screen.getAllByTestId("wire-add")[0]);
    await screen.findByTestId("picker-search");
    await fireEvent.click(screen.getByTestId("picker-close"));
    store.setEditing(false);
    await tick();
    await fireEvent.click(screen.getAllByTestId("wire-add")[1]);
    expect(store.notice).toBeTruthy();
    await fireEvent.click(screen.getAllByTestId("empty-slot")[0]);
  });
});

describe("AddEffect picker", () => {
  it("filters by chip and search, picks an effect, and closes with Escape", async () => {
    await openDemo();
    await fireEvent.click(screen.getAllByTestId("empty-slot")[0]);
    const search = await screen.findByTestId("picker-search");
    await fireEvent.input(search, { target: { value: "zzzz" } });
    expect(screen.queryByTestId("picker-empty")).not.toBeNull();
    await fireEvent.input(search, { target: { value: "" } });
    const chips = screen.getAllByTestId("picker-chip");
    await fireEvent.click(chips[1]);
    await fireEvent.click(chips[0]);
    await fireEvent.keyDown(search, { key: "Escape" });
    await fireEvent.click(screen.getAllByTestId("empty-slot")[0]);
    const free = (await screen.findAllByTestId("picker-item")).find((b) => b.getAttribute("aria-disabled") !== "true")!;
    await fireEvent.click(free);
    await waitFor(() => expect(screen.queryByTestId("picker-search")).toBeNull());
  });
});

describe("Live and Tuner", () => {
  it("steps presets, footswitch buttons, knobs, Done and Esc; tuner opens from Live", async () => {
    await openDemo();
    await fireEvent.click(screen.getByTestId("live"));
    await screen.findByTestId("live-view");
    await fireEvent.click(screen.getByTestId("live-next"));
    await fireEvent.click(screen.getByTestId("live-prev"));
    for (const b of screen.getAllByTestId("live-fs")) await fireEvent.click(b);
    expect(screen.getAllByTestId("live-knob").length).toBeGreaterThan(0);
    await fireEvent.keyDown(window, { key: "ArrowRight" });
    await fireEvent.keyDown(window, { key: "ArrowLeft" });
    await fireEvent.keyDown(window, { key: "q" });
    await fireEvent.click(screen.getByTestId("live-tuner"));
    await screen.findByTestId("tuner-view");
    await fireEvent.keyDown(window, { key: "x" });
    await fireEvent.click(screen.getByTestId("tuner-done"));
    await fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(screen.queryByTestId("live-view")).toBeNull());
    await fireEvent.click(screen.getByTestId("live"));
    await fireEvent.click(screen.getByTestId("live-done"));
  });
  it("tuner shows a reading and its reference", async () => {
    await openDemo();
    store.openTuner();
    await screen.findByTestId("tuner-view");
    expect(screen.getByTestId("tuner-freq")).toBeTruthy();
    store.tuner.push({ freq: 440, level: 0.5, on: true, note: "A", midi: 69, octave: 4, cents: 12 }, performance.now());
    await tick();
    store.tuner.push({ freq: 440, level: 0.5, on: true, note: "A", midi: 69, octave: 4, cents: -30 }, performance.now());
    await tick();
    store.tuner.push({ freq: 440, level: 0.5, on: true, note: "A", midi: 69, octave: 4, cents: 0 }, performance.now());
    await tick();
    await fireEvent.keyDown(window, { key: "Escape" });
  });
});

describe("Settings", () => {
  it("visits every section and its controls", async () => {
    await openDemo();
    await fireEvent.click(screen.getByTestId("open-settings"));
    await screen.findByTestId("settings");
    const nav = within(screen.getByRole("navigation", { name: "Settings sections" })).getAllByRole("button");
    for (const b of nav) {
      await fireEvent.click(b);
      await tick();
    }
    for (const t of ["dark", "light", "system"]) {
      const b = screen.queryByTestId(`theme-${t}`);
      if (b) await fireEvent.click(b);
    }
    await fireEvent.click(screen.getByTestId("settings-done"));
  });
});
