// The preset list's pointer and keyboard gestures: shift/ctrl selection ranges, export of the selection, touch long-press
// menu, right-click menus for filled and empty slots, drag and drop zones, search, and file import.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, createEvent, fireEvent, render, screen, waitFor } from "@testing-library/svelte";
import fx from "../../public/tree.json";
import { store } from "../lib/store.svelte";
import { presetSlots } from "../lib/model";
import PresetList from "./PresetList.svelte";

const rows = () => screen.getAllByTestId("preset-item");
const names = () => presetSlots(store.tree!).map((p) => p.name).filter(Boolean);

beforeEach(async () => {
  localStorage.clear();
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(fx))));
  await store.connect("sim");
  store.setEditing(true);
  store.sidebarOpen = true;
  store.notice = ""; store.writeError = "";
});
afterEach(async () => { cleanup(); vi.useRealTimers(); await store.disconnect(); vi.restoreAllMocks(); vi.unstubAllGlobals(); localStorage.clear(); });

describe("selecting presets", () => {
  it("ctrl-click starts a selection, shift-click extends a range from the anchor, ctrl-click again unticks", async () => {
    render(PresetList);
    await fireEvent.click(rows()[2], { ctrlKey: true });
    expect(screen.getByTestId("select-count").textContent).toBe("1 selected");
    await fireEvent.click(rows()[5], { shiftKey: true });
    expect(screen.getByTestId("select-count").textContent).toBe("4 selected");
    await fireEvent.click(rows()[3], { metaKey: true });
    expect(screen.getByTestId("select-count").textContent).toBe("3 selected");
    await fireEvent.click(rows()[0], { shiftKey: true }); // anchor is the last toggled row (3): range 0..3 backwards
    expect(Number(screen.getByTestId("select-count").textContent!.split(" ")[0])).toBeGreaterThanOrEqual(4);
    await fireEvent.click(screen.getByTestId("clear-selected"));
    expect(screen.getByTestId("select-count").textContent).toBe("0 selected");
    expect((screen.getByTestId("export-selected") as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByTestId("clear-selected") as HTMLButtonElement).disabled).toBe(true);
  });
  it("shift-click with no anchor selects just that row", async () => {
    render(PresetList);
    await fireEvent.click(rows()[4], { shiftKey: true });
    expect(screen.getByTestId("select-count").textContent).toBe("1 selected");
  });
  it("in selection mode a plain click toggles instead of switching; Done leaves selection mode", async () => {
    render(PresetList);
    const sel = vi.spyOn(store, "selectPreset").mockResolvedValue();
    await fireEvent.click(screen.getByTestId("select-presets"));
    expect(screen.getByTestId("select-presets").textContent).toBe("Done");
    await fireEvent.click(rows()[1]);
    expect(sel).not.toHaveBeenCalled();
    expect(screen.getAllByTestId("preset-check")).toHaveLength(rows().length);
    await fireEvent.click(screen.getByTestId("select-presets"));
    expect(screen.queryByTestId("select-bar")).toBeNull();
    await fireEvent.click(rows()[1]);
    expect(sel).toHaveBeenCalledWith(names()[1]);
  });
  it("exports the chosen presets and leaves selection mode only when it was saved", async () => {
    render(PresetList);
    const exp = vi.spyOn(store, "exportPresets").mockResolvedValueOnce(null).mockResolvedValueOnce("out.json");
    await fireEvent.click(rows()[0], { ctrlKey: true });
    await fireEvent.click(rows()[1], { ctrlKey: true });
    await fireEvent.click(screen.getByTestId("export-selected"));
    await waitFor(() => expect(exp).toHaveBeenCalledWith([names()[0], names()[1]]));
    expect(screen.getByTestId("select-bar")).toBeTruthy();
    await fireEvent.click(screen.getByTestId("export-selected"));
    await waitFor(() => expect(screen.queryByTestId("select-bar")).toBeNull());
  });
  it("disables the export while a backup is running", async () => {
    render(PresetList);
    await fireEvent.click(rows()[0], { ctrlKey: true });
    store.backup = { done: 0, total: 3, name: "x" };
    await waitFor(() => expect((screen.getByTestId("export-selected") as HTMLButtonElement).disabled).toBe(true));
    store.backup = null;
  });
});

describe("context menu", () => {
  it("right-click opens a menu for a preset: switch is hidden for the active one", async () => {
    render(PresetList);
    const active = rows().find((r) => r.getAttribute("aria-current") === "true")!;
    await fireEvent.contextMenu(active, { clientX: 20, clientY: 30 });
    expect(screen.getByTestId("preset-menu").getAttribute("aria-label")).toMatch(/ actions$/);
    expect(screen.queryByTestId("pmenu-switch")).toBeNull();
    await fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByTestId("preset-menu")).toBeNull();
    const other = rows().find((r) => r !== active)!;
    const sel = vi.spyOn(store, "selectPreset").mockResolvedValue();
    await fireEvent.contextMenu(other);
    await fireEvent.click(screen.getByTestId("pmenu-switch"));
    expect(sel).toHaveBeenCalled();
    expect(screen.queryByTestId("preset-menu")).toBeNull();
  });
  it("runs export, save as and delete from the menu", async () => {
    render(PresetList);
    const exp = vi.spyOn(store, "exportPreset").mockResolvedValue(null);
    const saveAs = vi.spyOn(store, "beginSaveAs");
    const del = vi.spyOn(store, "beginDelete");
    for (const [id, spy] of [["pmenu-export", exp], ["pmenu-saveas", saveAs], ["pmenu-delete", del]] as const) {
      await fireEvent.contextMenu(rows()[1]);
      await fireEvent.click(screen.getByTestId(id));
      expect(spy).toHaveBeenCalled();
    }
    store.cancelStore(); store.cancelDelete();
  });
  it("an empty slot offers to create a preset there, and clicking the slot does the same", async () => {
    render(PresetList);
    const empty = screen.getAllByTestId("preset-empty")[0];
    const begin = vi.spyOn(store, "beginStore");
    await fireEvent.contextMenu(empty);
    expect(screen.getByTestId("preset-menu").getAttribute("aria-label")).toBe("Empty slot actions");
    await fireEvent.click(screen.getByTestId("pmenu-create"));
    expect(begin).toHaveBeenCalledTimes(1);
    await fireEvent.click(empty);
    expect(begin).toHaveBeenCalledTimes(2);
  });
  it("a right-click on the scrim, a scroll or a resize closes it; a click right after opening does not", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(10_000);
    render(PresetList);
    await fireEvent.contextMenu(rows()[0]);
    const scrim = () => document.querySelector(".scrim") as HTMLElement;
    await fireEvent.click(scrim());
    expect(screen.queryByTestId("preset-menu")).not.toBeNull();
    vi.setSystemTime(11_000);
    await fireEvent.click(scrim());
    expect(screen.queryByTestId("preset-menu")).toBeNull();
    await fireEvent.contextMenu(rows()[0]);
    const ev = createEvent.contextMenu(scrim());
    await fireEvent(scrim(), ev);
    expect(ev.defaultPrevented).toBe(true);
    expect(screen.queryByTestId("preset-menu")).toBeNull();
    await fireEvent.contextMenu(rows()[0]);
    await fireEvent.scroll(window);
    expect(screen.queryByTestId("preset-menu")).toBeNull();
    await fireEvent.contextMenu(rows()[0]);
    await fireEvent(window, new Event("resize"));
    expect(screen.queryByTestId("preset-menu")).toBeNull();
  });
  it("a long touch press opens the menu and swallows the click that follows; mouse presses do not", async () => {
    vi.useFakeTimers();
    render(PresetList);
    const sel = vi.spyOn(store, "selectPreset").mockResolvedValue();
    const row = rows()[1];
    await fireEvent.pointerDown(row, { pointerType: "mouse" });
    vi.advanceTimersByTime(700);
    expect(screen.queryByTestId("preset-menu")).toBeNull();
    await fireEvent.pointerDown(row, { pointerType: "touch", clientX: 5, clientY: 5 });
    await fireEvent.pointerUp(row);
    vi.advanceTimersByTime(700);
    expect(screen.queryByTestId("preset-menu")).toBeNull();
    await fireEvent.pointerDown(row, { pointerType: "touch", clientX: 5, clientY: 5 });
    vi.advanceTimersByTime(600);
    await Promise.resolve();
    expect(screen.queryByTestId("preset-menu")).not.toBeNull();
    await fireEvent.click(row);
    expect(sel).not.toHaveBeenCalled();
    await fireEvent.keyDown(window, { key: "Escape" });
    await fireEvent.click(row);
    expect(sel).toHaveBeenCalledTimes(1);
  });
});

describe("drag and drop", () => {
  const dt = () => ({ effectAllowed: "", setData: vi.fn(), setDragImage: vi.fn() });
  let y = 0;
  /** jsdom has no DragEvent, so the pointer position is set by hand; `drop` reuses the last one. */
  const at = (type: "dragOver" | "drop", li: HTMLElement) => { const ev = createEvent[type](li); Object.defineProperty(ev, "clientY", { value: y }); return fireEvent(li, ev); };
  const dragOver = async (el: HTMLElement, frac: number) => {
    const li = el.closest("li")!;
    vi.spyOn(li, "getBoundingClientRect").mockReturnValue({ top: 100, height: 40, bottom: 140, left: 0, right: 100, width: 100, x: 0, y: 100, toJSON() {} } as DOMRect);
    y = 100 + 40 * frac;
    await at("dragOver", li);
    return li;
  };
  const drop = (li: HTMLElement) => at("drop", li);
  it("dropping on the middle swaps, on the top edge moves before, and on the bottom edge moves after", async () => {
    render(PresetList);
    const swap = vi.spyOn(store, "swapPreset").mockResolvedValue(true as never);
    const move = vi.spyOn(store, "movePreset").mockResolvedValue(true as never);
    const start = async (i: number) => { await fireEvent.dragStart(rows()[i], { dataTransfer: dt() }); };
    await start(0);
    let li = await dragOver(rows()[3], 0.5);
    expect(li.className).toMatch(/swap/);
    await drop(li);
    expect(swap).toHaveBeenCalledWith(0, 3);
    await start(0);
    li = await dragOver(rows()[3], 0.1);
    expect(li.className).toMatch(/before/);
    await drop(li);
    expect(move).toHaveBeenLastCalledWith(0, 2);
    await start(5);
    li = await dragOver(rows()[3], 0.9);
    expect(li.className).toMatch(/after/);
    await drop(li);
    expect(move).toHaveBeenLastCalledWith(5, 4);
    // Dropping onto itself, or onto its own neighbouring edge, changes nothing.
    await start(2);
    li = await dragOver(rows()[2], 0.5);
    await drop(li);
    await start(2);
    li = await dragOver(rows()[2], 0.1);
    await drop(li);
    expect(swap).toHaveBeenCalledTimes(1);
    expect(move).toHaveBeenCalledTimes(2);
  });
  it("a drop with nothing being dragged is ignored and drag end clears the highlight; empty rows cannot be dragged", async () => {
    render(PresetList);
    const swap = vi.spyOn(store, "swapPreset").mockResolvedValue(true as never);
    await fireEvent.drop(rows()[1].closest("li")!);
    expect(swap).not.toHaveBeenCalled();
    await fireEvent.dragStart(rows()[0], { dataTransfer: dt() });
    const li = await dragOver(rows()[1], 0.5);
    await fireEvent.dragEnd(rows()[0]);
    expect(li.className).not.toMatch(/swap/);
    const empty = screen.getAllByTestId("preset-empty")[0];
    expect(empty.getAttribute("draggable")).toBe("false");
    await fireEvent.dragStart(empty, { dataTransfer: dt() });
    const l2 = await dragOver(rows()[1], 0.5);
    expect(l2.className).not.toMatch(/swap/);
  });
  it("locked editing makes rows non-draggable", async () => {
    store.setEditing(false);
    render(PresetList);
    expect(rows()[0].getAttribute("draggable")).toBe("false");
    await fireEvent.dragStart(rows()[0], { dataTransfer: dt() });
  });
});

describe("search and import", () => {
  it("filters by name case-insensitively, hides empty slots and bank headers while searching", async () => {
    render(PresetList);
    expect(screen.getAllByTestId("preset-empty").length).toBeGreaterThan(0);
    const input = screen.getByPlaceholderText("Search");
    const word = names()[0].slice(0, 3).toUpperCase();
    await fireEvent.input(input, { target: { value: ` ${word} ` } });
    expect(screen.queryAllByTestId("preset-empty")).toHaveLength(0);
    for (const r of rows()) expect(r.textContent!.toLowerCase()).toContain(word.toLowerCase());
    await fireEvent.input(input, { target: { value: "zzzzzz-no-match" } });
    expect(screen.queryAllByTestId("preset-item")).toHaveLength(0);
  });
  it("imports files and shows the first problem as a write error; no files does nothing", async () => {
    render(PresetList);
    const imp = vi.spyOn(store, "importPresetFiles").mockResolvedValueOnce("f.json: bad").mockResolvedValueOnce(null);
    const input = screen.getByTestId("import-preset-file");
    await fireEvent.change(input, { target: { files: [new File(["x"], "f.json")] } });
    await waitFor(() => expect(store.writeError).toBe("f.json: bad"));
    store.writeError = "";
    await fireEvent.change(input, { target: { files: [] } });
    await waitFor(() => expect(imp).toHaveBeenCalledTimes(2));
    expect(store.writeError).toBe("");
    const click = vi.spyOn(input as HTMLInputElement, "click").mockImplementation(() => {});
    await fireEvent.click(screen.getByTestId("import-preset"));
    expect(click).toHaveBeenCalled();
  });
});
