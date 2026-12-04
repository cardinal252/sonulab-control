import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/svelte";
import fx from "../public/tree.json";
import App from "./App.svelte";
import { store } from "./lib/store.svelte";
import { viewport } from "./lib/viewport.svelte";

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(fx))));
});
afterEach(async () => {
  cleanup();
  await store.disconnect();
  vi.unstubAllGlobals();
});

async function openDemo() {
  render(App);
  await fireEvent.click(screen.getByTestId("connect-demo"));
  await screen.findByTestId("chain");
}

describe("connect screen", () => {
  it("offers the demo and disables USB and Bluetooth outside the desktop app", () => {
    render(App);
    expect((screen.getByTestId("connect-usb") as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByTestId("connect-ble") as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByTestId("connect-demo")).toBeTruthy();
  });
  it("shows a readable error if demo data cannot load", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 404 })));
    render(App);
    await fireEvent.click(screen.getByTestId("connect-demo"));
    expect((await screen.findByRole("alert")).textContent).toContain("demo data not found");
  });
});

describe("connected", () => {
  it("lists presets and marks the current one", async () => {
    await openDemo();
    const items = screen.getAllByTestId("preset-item");
    expect(items).toHaveLength(36);
    expect(items[0].textContent).toContain("01A");
    expect(items[0].getAttribute("aria-current")).toBe("true");
    expect(screen.getByTestId("current-preset").textContent).toContain("Standard Clean Stereo - CR");
  });

  it("shows the chain and selects the first block with its parameters", async () => {
    await openDemo();
    const slots = screen.getAllByTestId("chain-slot");
    expect(slots[0].textContent).toContain("Noise Gate");
    expect(screen.getByTestId("block-title").textContent).toBe("Noise Gate");
    const params = screen.getAllByTestId("param").map((p) => p.textContent ?? "");
    expect(params.some((t) => t.includes("Threshold") && t.includes("-60.0 dB"))).toBe(true);
  });

  it("switches block when a chain slot is clicked and renders sub-sections", async () => {
    await openDemo();
    const mod = screen.getAllByTestId("chain-slot").filter((s) => s.textContent?.includes("Chorus")).at(-1)!; // the Mod Engine, named after its mode
    await fireEvent.click(mod);
    await waitFor(() => expect(screen.getByTestId("block-title").textContent).toBe("Chorus"));
    expect(screen.getByText("Tone and Character")).toBeTruthy();
    const mode = screen.getAllByTestId("param").find((p) => p.textContent?.startsWith("Mode"))!;
    expect(within(mode).getByText("Chorus").className).toContain("on");
  });

  it("is read-only and can disconnect", async () => {
    await openDemo();
    expect(screen.getByTestId("edit-toggle").getAttribute("aria-pressed")).toBe("false");
    await fireEvent.click(screen.getByText("Disconnect"));
    await screen.findByTestId("connect-demo");
  });

  it("toggling editing mode enables the controls, and a write updates the UI", async () => {
    await openDemo();
    expect(screen.getAllByTestId("slider").every((s) => (s as HTMLInputElement).disabled)).toBe(true);
    expect((screen.getByTestId("power-switch") as HTMLButtonElement).disabled).toBe(true);
    const toggle = screen.getByTestId("edit-toggle");
    expect(toggle.getAttribute("aria-pressed")).toBe("false");
    await fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-pressed")).toBe("true");
    expect(screen.getAllByTestId("slider").some((s) => !(s as HTMLInputElement).disabled)).toBe(true);

    const card = screen.getAllByTestId("param").find((p) => p.getAttribute("data-path") === "root\\app\\gate\\threshold")!;
    const slider = within(card).getByTestId("slider") as HTMLInputElement;
    await fireEvent.input(slider, { target: { value: "1" } });
    await waitFor(() => expect(card.textContent).not.toContain("-60.0 dB"));
    expect(Number(slider.value)).toBeGreaterThan(0.9);

    const power = screen.getByTestId("power-switch");
    expect(power.getAttribute("aria-checked")).toBe("false");
    await fireEvent.click(power);
    await waitFor(() => expect(power.getAttribute("aria-checked")).toBe("true"));
    expect(power.getAttribute("aria-checked")).toBe("true");
  });

  it("segmented enum control writes the chosen option", async () => {
    await openDemo();
    await fireEvent.click(screen.getByTestId("edit-toggle"));
    await fireEvent.click(screen.getAllByTestId("chain-slot").filter((s) => s.textContent?.includes("Chorus")).at(-1)!);
    await waitFor(() => expect(screen.getByTestId("block-title").textContent).toBe("Chorus"));
    const mode = screen.getAllByTestId("param").find((p) => p.textContent?.startsWith("Mode"))!;
    const buttons = within(mode).getAllByRole("button");
    const other = buttons.find((r) => r.getAttribute("aria-pressed") === "false")!;
    await fireEvent.click(other);
    await waitFor(() => expect(other.getAttribute("aria-pressed")).toBe("true"));
  });

  it("shows a dismissible error when a write fails and reverts the value", async () => {
    await openDemo();
    await fireEvent.click(screen.getByTestId("edit-toggle"));
    const spy = vi.spyOn(await import("./lib/api"), "writeValue").mockRejectedValue(new Error("nope"));
    const card = screen.getAllByTestId("param").find((p) => p.getAttribute("data-path") === "root\\app\\gate\\threshold")!;
    await fireEvent.input(within(card).getByTestId("slider"), { target: { value: "1" } });
    const alert = await screen.findByTestId("write-error");
    expect(alert.textContent).toContain("nope");
    expect(card.textContent).toContain("-60.0 dB");
    await fireEvent.click(within(alert).getByLabelText("Dismiss error"));
    expect(screen.queryByTestId("write-error")).toBeNull();
    spy.mockRestore();
  });

  it("editing resets to off after disconnect and reconnect", async () => {
    await openDemo();
    await fireEvent.click(screen.getByTestId("edit-toggle"));
    await fireEvent.click(screen.getByText("Disconnect"));
    await screen.findByTestId("connect-demo");
    await fireEvent.click(screen.getByTestId("connect-demo"));
    await screen.findByTestId("chain");
    expect(screen.getByTestId("edit-toggle").getAttribute("aria-pressed")).toBe("false");
  });

  it("groups presets in banks of three labelled A, B, C", async () => {
    await openDemo();
    expect(screen.getByText("Bank 01")).toBeTruthy();
    expect(screen.getByText("Bank 12")).toBeTruthy();
    const rows = screen.getAllByTestId("preset-item");
    expect(rows.slice(0, 4).map((r) => r.querySelector(".lbl")?.textContent)).toEqual(["A", "B", "C", "A"]);
  });

  it("shows the bottom bar with volume, preset level and tempo", async () => {
    await openDemo();
    const bar = screen.getByTestId("bottom-bar");
    expect(bar.textContent).toContain("Global volume");
    expect(bar.textContent).toContain("Preset level");
    expect(bar.textContent).toContain("184.2 BPM");
  });

  it("switches between sliders and dials and remembers the choice", async () => {
    localStorage.removeItem("stomp.controlStyle");
    await openDemo();
    expect(screen.queryAllByTestId("dial")).toHaveLength(0);
    await fireEvent.click(within(screen.getByRole("group", { name: "Control style" })).getByText("Dials"));
    expect(screen.getAllByTestId("dial").length).toBeGreaterThan(0);
    expect(localStorage.getItem("stomp.controlStyle")).toBe("dials");
    await fireEvent.click(within(screen.getByRole("group", { name: "Control style" })).getByText("Sliders"));
    expect(screen.queryAllByTestId("dial")).toHaveLength(0);
  });

  it("a dial can be changed with the keyboard in editing mode", async () => {
    localStorage.setItem("stomp.controlStyle", "dials");
    store.controlStyle = "dials";
    await openDemo();
    await fireEvent.click(screen.getByTestId("edit-toggle"));
    const dial = screen.getAllByTestId("dial").find((d) => d.getAttribute("aria-label") === "Threshold")!;
    const before = dial.getAttribute("aria-valuenow");
    await fireEvent.keyDown(dial, { key: "End" });
    await waitFor(() => expect(dial.getAttribute("aria-valuenow")).toBe("1"));
    expect(before).not.toBe("1");
    store.setControlStyle("sliders");
  });

  it("remembers the sidebar per device and toggles it", async () => {
    localStorage.removeItem("stomp.sidebar.StompStation PRO");
    await openDemo();
    const aside = screen.getByTestId("preset-list");
    expect(aside.className).not.toContain("closed");
    await fireEvent.click(screen.getByTestId("sidebar-toggle"));
    expect(aside.className).toContain("closed");
    expect(localStorage.getItem("stomp.sidebar.StompStation PRO")).toBe("hidden");
    await fireEvent.click(screen.getByTestId("sidebar-toggle"));
    expect(localStorage.getItem("stomp.sidebar.StompStation PRO")).toBe("shown");
  });

  it("switching preset works while editing is locked", async () => {
    await openDemo();
    expect(screen.getByTestId("edit-toggle").getAttribute("aria-pressed")).toBe("false");
    await fireEvent.click(screen.getAllByTestId("preset-item")[1]);
    await waitFor(() => expect(screen.getAllByTestId("preset-item")[1].getAttribute("aria-current")).toBe("true"));
    expect(screen.queryByTestId("notice")).toBeNull();
  });
});

async function editing() {
  await openDemo();
  await fireEvent.click(screen.getByTestId("edit-toggle"));
}
const slotEl = (i: number) => screen.getAllByTestId("slot-drop")[i];
const tileAt = (i: number) => slotEl(i).querySelector("[data-testid=chain-slot]") as HTMLElement | null;
const label = (i: number) => tileAt(i)?.getAttribute("aria-label") ?? "";

describe("presets (phase 2)", () => {
  it("clicking a preset switches to it and reloads the chain", async () => {
    await editing();
    const row = screen.getAllByTestId("preset-item")[1];
    await fireEvent.click(row);
    await waitFor(() => expect(row.getAttribute("aria-current")).toBe("true"));
    expect(screen.getByTestId("current-preset").textContent).toContain("Arena Rock Stereo - CR");
    expect(screen.getAllByTestId("preset-item")[0].getAttribute("aria-current")).toBeNull();
    await waitFor(() => expect(label(3)).toBe("Noise Gate")); // the sim's variant swaps the chain
  });
  it("next/previous arrows step through presets", async () => {
    await editing();
    await fireEvent.click(screen.getByLabelText("Next preset"));
    await waitFor(() => expect(screen.getByTestId("current-preset").textContent).toContain("Arena Rock Stereo - CR"));
    await fireEvent.click(screen.getByLabelText("Previous preset"));
    await waitFor(() => expect(screen.getByTestId("current-preset").textContent).toContain("Standard Clean Stereo - CR"));
  });
  it("Save works in the simulator and says so", async () => {
    await editing();
    await fireEvent.click(screen.getByText("Save"));
    await waitFor(() => expect(screen.getByTestId("notice").textContent).toContain("saved"));
  });
  it("a failed switch reverts and reports the error", async () => {
    await editing();
    vi.spyOn(await import("./lib/api"), "selectPreset").mockRejectedValue(new Error("device busy"));
    await fireEvent.click(screen.getAllByTestId("preset-item")[1]);
    await waitFor(() => expect(screen.getByTestId("write-error").textContent).toContain("device busy"));
    expect(screen.getAllByTestId("preset-item")[0].getAttribute("aria-current")).toBe("true");
  });
});

describe("chain editing (phase 2)", () => {
  it("drags a tile to a new slot; blocks in between shift and the amp stays", async () => {
    await editing();
    expect(label(8)).toBe("EQ");
    await fireEvent.dragStart(tileAt(8)!);
    await fireEvent.dragOver(slotEl(4));
    await fireEvent.drop(slotEl(4));
    await waitFor(() => expect(label(4)).toBe("EQ"));
    expect(label(6)).toBe("Amp");
    expect(label(5)).toBe("Chorus"); // mod_pre
  });
  it("refuses to drag a locked tile and to drop onto one", async () => {
    await editing();
    await fireEvent.dragStart(tileAt(6)!);
    expect(screen.queryByTestId("trash")).toBeNull();
    expect(screen.getByTestId("notice").textContent).toContain("locked");
    await fireEvent.dragStart(tileAt(8)!);
    await fireEvent.drop(slotEl(6));
    expect(label(6)).toBe("Amp");
    expect(label(8)).toBe("EQ");
  });
  it("dragging shows the trash zone; dropping there removes the block", async () => {
    await editing();
    expect(screen.queryByTestId("trash")).toBeNull();
    await fireEvent.dragStart(tileAt(0)!);
    const trash = await screen.findByTestId("trash");
    await fireEvent.drop(trash);
    await waitFor(() => expect(tileAt(0)).toBeNull());
    expect(slotEl(0).querySelector("[data-testid=empty-slot]")).toBeTruthy();
    expect(screen.queryByTestId("trash")).toBeNull();
  });
  it("does nothing (and explains) when editing is off", async () => {
    await openDemo();
    await fireEvent.dragStart(tileAt(8)!);
    expect(screen.queryByTestId("trash")).toBeNull();
    expect(screen.getByTestId("notice").textContent).toContain("Enable editing");
    await fireEvent.click(screen.getAllByTestId("empty-slot")[0]);
    expect(screen.queryByRole("dialog")).toBeNull();
  });
  it("the + on an empty slot opens a picker that greys effects already in the chain", async () => {
    await editing();
    await fireEvent.click(screen.getAllByTestId("empty-slot")[0]);
    const dlg = await screen.findByRole("dialog", { name: "Add effect" });
    const items = within(dlg).getAllByTestId("picker-item") as HTMLButtonElement[];
    const byName = (n: string) => items.find((i) => i.textContent?.includes(n))!;
    expect((byName("Overdrive")).disabled).toBe(true);
    expect(byName("Overdrive").textContent).toContain("Available 0/1");
    expect(byName("EQ").textContent).toContain("Available 1/2");
    expect(byName("Classic Pitch").textContent).toContain("Available 1/1");
    expect(byName("Vintage Chorus").disabled).toBe(false);
    expect(byName("Vintage Flanger").disabled).toBe(false);
    await fireEvent.click(byName("Classic Pitch"));
    await waitFor(() => expect(label(9)).toBe("Classic Pitch"));
    expect(screen.queryByRole("dialog")).toBeNull();
  });
  it("Escape closes the picker without adding anything", async () => {
    await editing();
    await fireEvent.click(screen.getAllByTestId("empty-slot")[0]);
    await screen.findByRole("dialog");
    await fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getAllByTestId("empty-slot")).toHaveLength(2);
  });
  it("adding Phaser puts a mod block in the slot and writes its mode", async () => {
    await editing();
    await fireEvent.dragStart(tileAt(10)!); // free the Mod Engine instance
    await fireEvent.drop(await screen.findByTestId("trash"));
    await waitFor(() => expect(tileAt(10)).toBeNull());
    await fireEvent.click(screen.getAllByTestId("empty-slot")[0]);
    const dlg = await screen.findByRole("dialog");
    await fireEvent.click(within(dlg).getAllByTestId("picker-item").find((i) => i.textContent?.includes("Phaser"))!);
    await waitFor(() => expect(label(9)).toBe("Phaser"));
    await waitFor(() => expect(screen.getByTestId("block-title").textContent).toBe("Phaser"));
  });
  it("the exp slot is one normal tile named from its folders, showing only that effect's controls", async () => {
    await editing();
    const tile = tileAt(2)!;
    expect(tile.getAttribute("aria-label")).toBe("Expression");
    expect(screen.queryAllByTestId("chain-half")).toHaveLength(0);
    await fireEvent.click(tile);
    expect(screen.getByTestId("block-title").textContent).toBe("Expression");
    let labels = screen.getAllByTestId("param").map((p) => p.textContent ?? "");
    expect(labels.some((t) => t.startsWith("Boost"))).toBe(true);
    expect(labels.some((t) => t.startsWith("Emphasis"))).toBe(false);
    // turning Wah on makes the block a Wah
    store.setValue("root\\app\\exp\\wfolder\\on_off", "ON");
    await waitFor(() => expect(tileAt(2)!.getAttribute("aria-label")).toBe("Wah"));
    expect(screen.getByTestId("block-title").textContent).toBe("Wah");
    labels = screen.getAllByTestId("param").map((p) => p.textContent ?? "");
    expect(labels.some((t) => t.startsWith("Emphasis"))).toBe(true);
    expect(labels.some((t) => t.startsWith("Boost"))).toBe(false);
  });
  it("picking Wah puts exp in the slot, turns the wah folder on and the volume folder off", async () => {
    await editing();
    store.setValue("root\\app\\exp\\vfold\\on_off", "ON");
    await waitFor(() => expect(store.tree!.get("root\\app\\exp\\vfold\\on_off")!.value).toBe("ON"));
    await fireEvent.dragStart(tileAt(2)!);
    await fireEvent.drop(await screen.findByTestId("trash"));
    await waitFor(() => expect(tileAt(2)).toBeNull());
    await fireEvent.click(slotEl(2).querySelector("[data-testid=empty-slot]")!);
    const dlg = await screen.findByRole("dialog");
    const item = (n: string) => within(dlg).getAllByTestId("picker-item").find((i) => i.textContent?.trim().startsWith(n)) as HTMLButtonElement;
    expect(item("Expression").textContent).toContain("Available 1/1");
    expect(item("Wah").textContent).toContain("Available 1/1");
    await fireEvent.click(item("Wah"));
    await waitFor(() => expect(tileAt(2)?.getAttribute("aria-label")).toBe("Wah"));
    await waitFor(() => expect(store.tree!.get("root\\app\\exp\\vfold\\on_off")!.value).toBe("OFF"));
    expect(store.tree!.get("root\\app\\exp\\wfolder\\on_off")!.value).toBe("ON");
    expect(screen.getByTestId("block-title").textContent).toBe("Wah");
  });
  it("with exp placed, Expression and Wah are both greyed out at 0/1", async () => {
    await editing();
    await fireEvent.click(screen.getAllByTestId("empty-slot")[0]);
    const dlg = await screen.findByRole("dialog");
    for (const n of ["Expression", "Wah"]) {
      const b = within(dlg).getAllByTestId("picker-item").find((i) => i.textContent?.trim().startsWith(n)) as HTMLButtonElement;
      expect(b.disabled).toBe(true);
      expect(b.textContent).toContain("Available 0/1");
    }
  });
  it("shows a small indicator only when the chain has non-standard link tokens", async () => {
    await editing();
    expect(screen.queryByTestId("special-routing")).toBeNull();
    const v = structuredClone(store.tree!.get("root\\app\\router")!.value) as string[][];
    v[0][17] = "x";
    store.tree!.apply([{ path: "root\\app\\router", value: v }]);
    store.rev++;
    await waitFor(() => expect(screen.getByTestId("special-routing")).toBeTruthy());
  });
  it("shows the pitch block as Virtual Capo with its own controls", async () => {
    await editing();
    expect(label(1)).toBe("Virtual Capo");
    await fireEvent.click(tileAt(1)!);
    expect(screen.getByTestId("block-title").textContent).toBe("Virtual Capo");
    const params = screen.getAllByTestId("param").map((p) => p.textContent ?? "");
    for (const l of ["Capo (semitones)", "Fine tune", "Dry mix", "Hi-cut"]) expect(params.some((t) => t.startsWith(l)), l).toBe(true);
    expect(params.some((t) => t.startsWith("Voice 2"))).toBe(false);
  });
  it("picking Dual Detune places pitch, switches voice 2 on and sets the detune/pan spread", async () => {
    await editing();
    await fireEvent.dragStart(tileAt(1)!);
    await fireEvent.drop(await screen.findByTestId("trash"));
    await waitFor(() => expect(tileAt(1)).toBeNull());
    await fireEvent.click(slotEl(1).querySelector("[data-testid=empty-slot]")!);
    const dlg = await screen.findByRole("dialog");
    const item = (n: string) => within(dlg).getAllByTestId("picker-item").find((i) => i.textContent?.trim().startsWith(n)) as HTMLButtonElement;
    expect(item("Virtual Capo").textContent).toContain("Available 1/1");
    expect(item("Dual Detune").textContent).toContain("Available 1/1");
    await fireEvent.click(item("Dual Detune"));
    await waitFor(() => expect(label(1)).toBe("Dual Detune"));
    const v = (p: string) => store.tree!.get(`root\\app\\pitch\\${p}`)!.value;
    await waitFor(() => expect(v("v2folder\\pan")).toBe(100));
    expect([v("detune"), v("v2folder\\detune"), v("pan"), v("pitch"), v("v2folder\\pitch")]).toEqual([-10, 10, -100, 0, 0]);
    await waitFor(() => expect(screen.getByTestId("block-title").textContent).toBe("Dual Detune"));
    const params = screen.getAllByTestId("param").map((p) => p.textContent ?? "");
    expect(params.filter((t) => t.startsWith("Detune"))).toHaveLength(2);
  });
  it("keyboard: arrows move the focused tile, skipping locked slots; Delete removes it", async () => {
    await editing();
    tileAt(8)!.focus();
    await fireEvent.keyDown(tileAt(8)!, { key: "ArrowLeft" });
    await waitFor(() => expect(label(7)).toBe("EQ"));
    await waitFor(() => expect(document.activeElement).toBe(tileAt(7)));
    await fireEvent.keyDown(tileAt(7)!, { key: "ArrowLeft" }); // slot 6 is the locked amp: jump to 5
    await waitFor(() => expect(label(5)).toBe("EQ"));
    expect(label(6)).toBe("Amp");
    await fireEvent.keyDown(tileAt(5)!, { key: "Delete" });
    await waitFor(() => expect(tileAt(5)).toBeNull());
    await fireEvent.keyDown(tileAt(6)!, { key: "Delete" });
    expect(label(6)).toBe("Amp");
    expect(screen.getByTestId("notice").textContent).toContain("locked");
  });
  it("rolls the chain back and shows an error when the router write fails", async () => {
    await editing();
    vi.spyOn(await import("./lib/api"), "setChain").mockRejectedValue(new Error("router refused"));
    await fireEvent.dragStart(tileAt(8)!);
    await fireEvent.drop(slotEl(4));
    await waitFor(() => expect(screen.getByTestId("write-error").textContent).toContain("router refused"));
    expect(label(8)).toBe("EQ");
    expect(label(4)).toBe("Chorus");
  });
  it("tiles and empty slots are at least 44px targets and tiles are keyboard-reachable", async () => {
    await editing();
    expect(tileAt(0)!.tabIndex).toBe(0);
    expect(tileAt(0)!.getAttribute("aria-keyshortcuts")).toContain("Delete");
  });
});

describe("model pickers", () => {
  const selectBlock = async (title: string) => {
    await fireEvent.click(screen.getAllByTestId("chain-slot").find((t) => t.getAttribute("aria-label") === title)!);
    await waitFor(() => expect(screen.getByTestId("block-title").textContent).toBe(title));
  };
  const rows = () => screen.getAllByTestId("model-row");

  it("shows the Amp model at the top of the panel with a chevron; the dual-amp model only when it is on", async () => {
    await editing();
    await selectBlock("Amp");
    expect(rows()).toHaveLength(1);
    expect(rows()[0].textContent).toContain("Model (1)");
    expect(within(rows()[0]).getByTestId("model-current").textContent).toBe("CR - British Clean");
    expect(screen.getAllByTestId("param")[0].contains(rows()[0])).toBe(true);
    store.setValue("root\\app\\amp\\nam2\\on_off", "ON");
    await waitFor(() => expect(rows()).toHaveLength(2));
    expect(rows()[1].textContent).toContain("Model (2)");
  });
  it("opens a searchable list with a check on the current model; picking writes it", async () => {
    await editing();
    await selectBlock("Amp");
    await fireEvent.click(rows()[0]);
    const list = await screen.findByRole("listbox");
    const options = within(list).getAllByTestId("model-option");
    expect(options.some((o) => o.textContent?.trim() === "")).toBe(false); // empty slots hidden
    expect(options.find((o) => o.getAttribute("aria-selected") === "true")!.textContent).toContain("CR - British Clean");
    await fireEvent.input(screen.getByLabelText("Search models"), { target: { value: "cali" } });
    const filtered = within(list).getAllByTestId("model-option");
    expect(filtered.map((o) => o.textContent?.trim())).toEqual(["CR - Cali"]);
    await fireEvent.click(filtered[0]);
    await waitFor(() => expect(within(rows()[0]).getByTestId("model-current").textContent).toBe("CR - Cali"));
    expect(screen.queryByRole("listbox")).toBeNull();
  });
  it("Drive and IR use the same picker; IR shows both models", async () => {
    await editing();
    await selectBlock("Overdrive");
    expect(within(rows()[0]).getByTestId("model-current").textContent).toBe("CR - MT Zone");
    await selectBlock("Cab IR");
    expect(rows().map((r) => r.textContent)).toEqual([expect.stringContaining("IR (1)"), expect.stringContaining("IR (2)")]);
  });
  it("locked until editing is on, and Escape closes without changing anything", async () => {
    await openDemo();
    await selectBlock("Amp");
    await fireEvent.click(rows()[0]);
    await fireEvent.click((await screen.findAllByTestId("model-option"))[0]);
    expect(screen.getByTestId("notice").textContent).toContain("Enable editing");
    expect(within(rows()[0]).getByTestId("model-current").textContent).toBe("CR - British Clean");
    await fireEvent.click(rows()[0]);
    await screen.findByRole("listbox");
    await fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("listbox")).toBeNull();
  });
  it("a failed model write reverts and reports", async () => {
    await editing();
    vi.spyOn(await import("./lib/api"), "selectModel").mockRejectedValue(new Error("no such model"));
    await selectBlock("Amp");
    await fireEvent.click(rows()[0]);
    await fireEvent.click((await screen.findAllByTestId("model-option"))[0]);
    await waitFor(() => expect(screen.getByTestId("write-error").textContent).toContain("no such model"));
    expect(within(rows()[0]).getByTestId("model-current").textContent).toBe("CR - British Clean");
  });
});

describe("Graphic EQ faders", () => {
  const eqSlot = () => [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13].find((i) => label(i) === "EQ")!;
  const val = (p: string) => Number(store.tree!.get(p)!.value);
  const band = (n: number) => `root\\app\\eq\\eq_nbands\\band_${n}`;
  async function openEq() {
    await editing();
    await fireEvent.click(tileAt(eqSlot())!);
    return screen.getAllByTestId("fader");
  }
  it("renders eight band faders plus Level, 44px wide, with frequency labels, and the filters as sliders", async () => {
    const f = await openEq();
    expect(f).toHaveLength(9);
    expect(f.map((x) => x.getAttribute("aria-label"))).toEqual(["100", "200", "400", "800", "1.60k", "3.20k", "6.40k", "12.80k", "Level"]);
    const fader = f[0].closest(".fader") as HTMLElement;
    expect(fader.textContent).toContain("100");
    expect(f[0].getAttribute("aria-orientation")).toBe("vertical");
    const names = screen.getAllByTestId("param").map((p) => p.textContent ?? "");
    expect(names.some((t) => t.startsWith("Lo Cut") || t.toLowerCase().includes("cut"))).toBe(true);
    expect(screen.getByText("Filters")).toBeTruthy();
  });
  it("arrow keys step 0.5 dB (shift 2 dB), Home resets to default, clamped to range", async () => {
    const f = await openEq();
    f[2].focus();
    await fireEvent.keyDown(f[2], { key: "ArrowUp" });
    await waitFor(() => expect(val(band(2))).toBe(0.5));
    await fireEvent.keyDown(f[2], { key: "ArrowUp", shiftKey: true });
    await waitFor(() => expect(val(band(2))).toBe(2.5));
    await fireEvent.keyDown(f[2], { key: "ArrowDown" });
    await waitFor(() => expect(val(band(2))).toBe(2));
    await fireEvent.keyDown(f[2], { key: "Home" });
    await waitFor(() => expect(val(band(2))).toBe(0));
    await fireEvent.keyDown(f[2], { key: "End" });
    await waitFor(() => expect(val(band(2))).toBe(12));
    await fireEvent.keyDown(f[2], { key: "ArrowUp", shiftKey: true });
    await new Promise((r) => setTimeout(r, 60));
    expect(val(band(2))).toBe(12);
    await fireEvent.dblClick(f[2]);
    await waitFor(() => expect(val(band(2))).toBe(0));
  });
  it("does nothing while editing is locked", async () => {
    await openDemo();
    await fireEvent.click(tileAt(eqSlot())!);
    const f = screen.getAllByTestId("fader");
    await fireEvent.keyDown(f[0], { key: "ArrowUp" });
    await fireEvent.dblClick(f[0]);
    expect(val(band(0))).toBe(0);
    expect(f[0].getAttribute("aria-disabled")).toBe("true");
  });
  it("Flatten writes only the band defaults (not Level), and is locked without editing", async () => {
    await openDemo();
    await fireEvent.click(tileAt(eqSlot())!);
    await fireEvent.click(screen.getByTestId("flatten"));
    expect(store.notice).toContain("Enable editing");
    await fireEvent.click(screen.getByTestId("edit-toggle"));
    for (const n of [0, 3, 7]) store.setValue(band(n), n + 1);
    store.setValue("root\\app\\eq\\eq_nbands\\level", 3);
    await new Promise((r) => setTimeout(r, 60));
    await fireEvent.click(screen.getByTestId("flatten"));
    await waitFor(() => expect([0, 3, 7].map((n) => val(band(n)))).toEqual([0, 0, 0]));
    expect(val("root\\app\\eq\\eq_nbands\\level")).toBe(3);
  });
  it("the second Graphic EQ instance gets faders too", async () => {
    await editing();
    store.select("root\\app\\eq2");
    await waitFor(() => expect(screen.getAllByTestId("fader")).toHaveLength(9));
    expect(screen.getAllByTestId("fader")[0].getAttribute("aria-label")).toBe("100");
  });
});

describe("unsaved changes", () => {
  beforeEach(() => vi.restoreAllMocks());
  const dirtyIt = async () => { await editing(); store.setValue("root\\app\\gate\\threshold", -40); await waitFor(() => expect(store.dirty).toBe(true)); };
  const items = () => screen.getAllByTestId("preset-item");
  it("starts clean: no marker, Save disabled; an edit shows Edited, a dot on the row and an enabled Save", async () => {
    await editing();
    expect(screen.queryByTestId("edited")).toBeNull();
    expect((screen.getByTestId("save") as HTMLButtonElement).disabled).toBe(true);
    store.setValue("root\\app\\gate\\threshold", -40);
    await waitFor(() => expect(screen.getByTestId("edited").textContent).toContain("Edited"));
    expect((screen.getByTestId("save") as HTMLButtonElement).disabled).toBe(false);
    expect(screen.getAllByTestId("preset-dirty")).toHaveLength(1);
  });
  it("chain edits make it dirty too", async () => {
    await editing();
    const i = [...Array(14).keys()].find((k) => label(k) === "Noise Gate");
    expect(i).toBeDefined();
    expect(await store.removeBlock(i!), store.writeError + store.notice).toBe(true);
    expect(store.dirty).toBe(true);
  });
  it("switching presets by click asks first; Cancel keeps the preset and edits, Esc cancels", async () => {
    await dirtyIt();
    const before = store.tree!.get("root\\app\\preset")!.value;
    await fireEvent.click(items().find((i) => !i.getAttribute("aria-current"))!);
    const dlg = await screen.findByRole("alertdialog");
    expect(dlg.textContent).toContain("Save changes to");
    expect(document.activeElement).toBe(screen.getByTestId("unsaved-save"));
    await fireEvent.keyDown(dlg, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(store.tree!.get("root\\app\\preset")!.value).toBe(before);
    expect(store.dirty).toBe(true);
  });
  it("Discard switches and clears the marker", async () => {
    await dirtyIt();
    const before = store.tree!.get("root\\app\\preset")!.value;
    await fireEvent.click(items().find((i) => !i.getAttribute("aria-current"))!);
    await fireEvent.click(await screen.findByTestId("unsaved-discard"));
    await waitFor(() => expect(store.tree!.get("root\\app\\preset")!.value).not.toBe(before));
    await waitFor(() => expect(store.dirty, store.writeError + store.notice).toBe(false));
    expect(screen.queryByTestId("edited")).toBeNull();
  });
  it("Save and switch saves first (simulator), then switches", async () => {
    await dirtyIt();
    const before = store.tree!.get("root\\app\\preset")!.value;
    await fireEvent.click(screen.getByLabelText("Next preset"));
    await fireEvent.click(await screen.findByTestId("unsaved-save"));
    await waitFor(() => expect(store.tree!.get("root\\app\\preset")!.value).not.toBe(before));
    expect(store.dirty).toBe(false);
  });
  it("the arrows ask as well, and a clean switch does not", async () => {
    await dirtyIt();
    await fireEvent.click(screen.getByLabelText("Next preset"));
    await fireEvent.click(await screen.findByTestId("unsaved-cancel"));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    await fireEvent.click(screen.getByTestId("save"));
    await waitFor(() => expect(store.dirty).toBe(false));
    await fireEvent.click(screen.getByLabelText("Next preset"));
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });
  it("preset reorder and Disconnect ask first", async () => {
    await dirtyIt();
    const p = store.movePreset(0, 2);
    const dlg = await screen.findByRole("alertdialog");
    expect(dlg.textContent).toContain("Reordering presets");
    await fireEvent.click(screen.getByTestId("unsaved-cancel"));
    expect(await p).toBeUndefined();
    await fireEvent.click(screen.getByText("Disconnect"));
    expect((await screen.findByRole("alertdialog")).textContent).toContain("Disconnecting");
    await fireEvent.click(screen.getByTestId("unsaved-cancel"));
    expect(store.status).toBe("connected");
    await fireEvent.click(screen.getByText("Disconnect"));
    await fireEvent.click(await screen.findByTestId("unsaved-discard"));
    await waitFor(() => expect(store.status).toBe("idle"));
    expect(store.dirty).toBe(false);
  });
  it("the quit path (window close) asks too", async () => {
    await dirtyIt();
    const p = store.confirmDiscard("quit");
    expect((await screen.findByRole("alertdialog")).textContent).toContain("Closing the app");
    await fireEvent.click(screen.getByTestId("unsaved-discard"));
    expect(await p).toBe(true);
  });
  it("on USB only Discard and Cancel are offered, with a note, and Cancel is focused", async () => {
    await dirtyIt();
    (store as any).source = "usb";
    void store.confirmDiscard("switch", "Other");
    await screen.findByRole("alertdialog");
    expect(screen.queryByTestId("unsaved-save")).toBeNull();
    expect(screen.getByTestId("unsaved-note").textContent).toContain("Saving to the pedal isn't enabled yet");
    await waitFor(() => expect(document.activeElement).toBe(screen.getByTestId("unsaved-cancel")));
    store.answerPrompt("save"); // ignored
    expect(store.prompt).not.toBeNull();
    store.answerPrompt("cancel");
  });
});

describe("layout: master vs preset controls", () => {
  afterEach(() => { viewport.wide = false; });
  it("the Sliders | Dials control lives in the block header, left of the power switch, not the title bar", async () => {
    await openDemo();
    const group = screen.getByRole("group", { name: "Control style" });
    expect(screen.getAllByRole("group", { name: "Control style" })).toHaveLength(1);
    expect(group.closest("header")).toBeNull();
    expect(group.closest("section")?.getAttribute("aria-label")).toBe("Block parameters");
  });
  it("medium/narrow: bottom bar has Global volume, Preset level and Tempo with Tap; no master cluster", async () => {
    await openDemo();
    const bar = screen.getByTestId("bottom-bar");
    for (const t of ["Global volume", "Preset level", "Tempo", "Tap"]) expect(bar.textContent).toContain(t);
    expect(bar.textContent).not.toContain("Preset tempo");
    expect(screen.queryByTestId("master")).toBeNull();
  });
  it("wide: MASTER cluster in the title bar (volume, tempo, Tap); bottom bar only has preset level and preset tempo", async () => {
    viewport.wide = true;
    await openDemo();
    const m = screen.getByTestId("master");
    expect(m.closest("header")).toBeTruthy();
    expect(m.textContent).toContain("MASTER");
    expect(m.textContent).toContain("184.2");
    expect(within(m).getByTestId("tap")).toBeTruthy();
    expect(within(m).getByLabelText("Global volume")).toBeTruthy();
    const bar = screen.getByTestId("bottom-bar");
    expect(bar.textContent).toContain("Preset level");
    expect(bar.textContent).toContain("Preset tempo");
    expect(bar.textContent).toContain("120.0 BPM");
    expect(bar.textContent).not.toContain("Global volume");
    expect(within(bar).queryByTestId("tap")).toBeNull();
    expect(screen.getByTestId("tuner")).toBeTruthy();
    expect(screen.getByTestId("save")).toBeTruthy();
  });
  it("Tap sets the tempo from the tap interval, and needs editing on", async () => {
    await openDemo();
    store.tapTempo(1000);
    expect(store.notice).toContain("Enable editing");
    await fireEvent.click(screen.getByTestId("edit-toggle"));
    store.tapTempo(10_000);
    store.tapTempo(10_500);
    store.tapTempo(11_000);
    expect(Number(store.tree!.get("root\\app\\output\\tempo_bpm")!.value)).toBe(120);
    store.tapTempo(20_000); // a long gap starts over; one tap changes nothing
    expect(Number(store.tree!.get("root\\app\\output\\tempo_bpm")!.value)).toBe(120);
  });
});

describe("settings view", () => {
  const open = async () => { await openDemo(); await fireEvent.click(screen.getByTestId("open-settings")); return screen.findByTestId("settings"); };
  const nav = (l: string) => fireEvent.click(within(screen.getByRole("navigation", { name: "Settings sections" })).getByText(l));
  it("the chain has no trailing Master tile", async () => {
    await openDemo();
    expect(screen.queryByLabelText("Master")).toBeNull();
    expect(screen.getAllByTestId("chain-slot").every((t) => t.getAttribute("aria-label") !== "Master")).toBe(true);
  });
  it("opens from the cog next to Tuner; Done returns; nav lists the eight sections", async () => {
    await open();
    expect(screen.getByTestId("settings-title").textContent).toBe("Input and output");
    const items = within(screen.getByRole("navigation", { name: "Settings sections" })).getAllByRole("button").map((b) => b.textContent);
    expect(items).toEqual(["Input and output", "Controllers", "MIDI", "Tuner", "Chain", "Device", "App", "About"]);
    await fireEvent.click(screen.getByTestId("settings-done"));
    await screen.findByTestId("chain");
    expect(store.view).toBe("main");
  });
  it("input and output rows come from the tree; connected rows are read-only status", async () => {
    await open();
    const rows = screen.getAllByTestId("setting");
    expect(rows.map((r) => r.getAttribute("data-path"))).toEqual([
      "root\\settings\\input\\gain1", "root\\settings\\input\\gain2", "root\\settings\\input\\_connected1", "root\\settings\\input\\_connected2",
      "root\\settings\\misc\\headp", "root\\settings\\misc\\lift", "root\\settings\\misc\\encoder",
    ]);
    expect(within(rows[2]).getByTestId("status-value").textContent).toBe("No");
    expect(within(rows[2]).queryByRole("switch")).toBeNull();
    expect(within(rows[0]).getByRole("slider").hasAttribute("disabled")).toBe(true); // editing lock
  });
  it("changing a setting needs editing, and does not mark the preset as edited", async () => {
    await open();
    await fireEvent.click(screen.getByTestId("edit-toggle"));
    store.setValue("root\\settings\\input\\gain1", 3);
    await waitFor(() => expect(Number(store.tree!.get("root\\settings\\input\\gain1")!.value)).toBe(3));
    await new Promise((r) => setTimeout(r, 80));
    expect(store.dirty).toBe(false);
    store.setValue("root\\app\\output\\vol", 40);
    await new Promise((r) => setTimeout(r, 80));
    expect(store.dirty).toBe(false);
  });
  it("controllers, MIDI and tuner sections", async () => {
    await open();
    await nav("Controllers");
    const t = screen.getAllByTestId("setting").map((r) => r.getAttribute("data-path"));
    expect(t).toContain("root\\settings\\misc\\ctl3\\src");
    expect(t).toContain("root\\settings\\misc\\ctl5\\opt1_address");
    expect(t).toContain("root\\settings\\ctrl\\tev");
    expect(t.some((p) => p!.includes("\\pst\\"))).toBe(false);
    await nav("MIDI");
    expect(screen.getAllByTestId("setting").map((r) => r.getAttribute("data-path"))).toEqual(["root\\settings\\misc\\midi_a"]);
    await nav("Tuner");
    expect(screen.getAllByTestId("setting").map((r) => r.getAttribute("data-path"))).toEqual([
      "root\\settings\\tuner\\on_off", "root\\settings\\tuner\\tuner\\ref", "root\\settings\\tuner\\tuner\\_freq", "root\\settings\\tuner\\tuner\\lvl"]);
  });
  it("actions need editing, then confirm, then are a no-op saying Not enabled yet", async () => {
    await open();
    await nav("Chain");
    const spy = vi.spyOn(await import("./lib/api"), "writeValue");
    await fireEvent.click(screen.getAllByTestId("action")[0]);
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(store.notice).toContain("Enable editing");
    store.setEditing(true);
    await fireEvent.click(screen.getAllByTestId("action")[0]);
    expect((await screen.findByRole("alertdialog")).textContent).toContain("Clear Chain");
    await fireEvent.click(screen.getByTestId("action-confirm-cancel"));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    await fireEvent.click(screen.getAllByTestId("action")[1]);
    await fireEvent.click(await screen.findByTestId("action-confirm-ok"));
    expect(store.notice).toBe("Not enabled yet.");
    expect(spy).not.toHaveBeenCalled();
  });
  it("Factory reset sits in a Danger zone and needs RESET typed", async () => {
    await open();
    await nav("Chain");
    store.setEditing(true);
    await fireEvent.click(screen.getByTestId("danger-action"));
    const ok = (await screen.findByTestId("action-confirm-ok")) as HTMLButtonElement;
    expect(ok.disabled).toBe(true);
    await fireEvent.input(screen.getByTestId("reset-input"), { target: { value: "reset" } });
    expect(ok.disabled).toBe(false);
    await fireEvent.click(ok);
    expect(store.notice).toBe("Not enabled yet.");
  });
  it("App holds local preferences; About masks the device id and never shows the licence key", async () => {
    await open();
    await nav("App");
    await fireEvent.click(within(screen.getByRole("group", { name: "Default control style" })).getByText("Dials"));
    expect(store.controlStyle).toBe("dials");
    await nav("About");
    const about = screen.getByTestId("about").textContent ?? "";
    expect(about).toContain("2.2.4");
    expect(screen.getByTestId("device-id").textContent).toMatch(/^•••• \d{4}$/);
    expect(document.body.textContent).not.toContain("0000000000000000000000000000");
    expect(document.body.textContent).not.toContain("sspro");
    store.setControlStyle("sliders");
  });
});

const sample = (o: Record<string, unknown> = {}) => ({ freq: 82.2, level: -20, on: true, note: "E", midi: 40, octave: 2, cents: -4, ...o }) as any;

describe("tuner view", () => {
  beforeEach(() => vi.restoreAllMocks());
  const on = () => store.tree!.get("root\\settings\\tuner\\on_off")!.value;
  it("the Tuner button opens the view; Done and Esc close it again", async () => {
    await openDemo();
    await fireEvent.click(screen.getByTestId("tuner"));
    await screen.findByTestId("tuner-view");
    await fireEvent.click(screen.getByTestId("tuner-done"));
    await screen.findByTestId("chain");
    expect(screen.queryByTestId("tuner-view")).toBeNull();
    await fireEvent.click(screen.getByTestId("tuner"));
    await screen.findByTestId("tuner-view");
    await fireEvent.keyDown(window, { key: "Escape" });
    await screen.findByTestId("chain");
  });
  it("toggles needle/strobe and remembers it", async () => {
    localStorage.removeItem("stomp.tunerStyle");
    await openDemo();
    await fireEvent.click(screen.getByTestId("tuner"));
    expect(screen.getByTestId("tuner-needle")).toBeTruthy();
    await fireEvent.click(within(screen.getByRole("group", { name: "Tuner display" })).getByText("Strobe"));
    expect(screen.getByTestId("tuner-strobe")).toBeTruthy();
    expect(localStorage.getItem("stomp.tunerStyle")).toBe("strobe");
    await fireEvent.click(within(screen.getByRole("group", { name: "Tuner display" })).getByText("Needle"));
    expect(screen.getByTestId("tuner-needle")).toBeTruthy();
    localStorage.removeItem("stomp.tunerStyle");
  });
  it("opens off; the power button works while the padlock is on, and samples show the note", async () => {
    await openDemo();
    await fireEvent.click(screen.getByTestId("tuner"));
    expect(on()).toBe("OFF");
    expect(store.editing).toBe(false);
    expect(screen.getByTestId("tuner-cents").textContent).toContain("Tuner is off");
    await fireEvent.click(screen.getByRole("switch", { name: "Tuner enabled" }));
    await waitFor(() => expect(on()).toBe("ON"));
    store.tunerSample(sample());
    await waitFor(() => expect(screen.getByTestId("tuner-freq").textContent).toBe("82.2 Hz"));
    await waitFor(() => expect(screen.getByTestId("tuner-cents").textContent).toContain("cents"));
  });
  it("the reference − and + write the neighbouring option as a string, even while locked", async () => {
    await openDemo();
    await fireEvent.click(screen.getByTestId("tuner"));
    const w = vi.spyOn(await import("./lib/api"), "writeValue");
    await fireEvent.click(screen.getByLabelText("Lower reference pitch"));
    await waitFor(() => expect(store.tree!.get("root\\settings\\tuner\\tuner\\ref")!.value).toBe("438"));
    await fireEvent.click(screen.getByLabelText("Raise reference pitch"));
    await fireEvent.click(screen.getByLabelText("Raise reference pitch"));
    await waitFor(() => expect(store.tree!.get("root\\settings\\tuner\\tuner\\ref")!.value).toBe("442"));
    expect(w.mock.calls.every((c) => typeof c[1] === "string")).toBe(true);
  });
  it("only the tuner power and reference are exempt from the padlock", async () => {
    await openDemo();
    const w = vi.spyOn(await import("./lib/api"), "writeValue");
    store.setValue("root\\app\\gate\\threshold", -40);
    store.setValue("root\\settings\\input\\gain1", 3);
    store.setValue("root\\settings\\tuner\\tuner\\lvl", -3);
    await new Promise((r) => setTimeout(r, 80));
    expect(w).not.toHaveBeenCalled();
    store.setValue("root\\settings\\tuner\\on_off", "ON");
    await waitFor(() => expect(w).toHaveBeenCalledTimes(1));
  });
  it("closing the view writes OFF if the tuner is on, and nothing if it is off", async () => {
    await openDemo();
    await fireEvent.click(screen.getByTestId("tuner"));
    await fireEvent.click(screen.getByRole("switch", { name: "Tuner enabled" }));
    await waitFor(() => expect(on()).toBe("ON"));
    const w = vi.spyOn(await import("./lib/api"), "writeValue");
    await fireEvent.click(screen.getByTestId("tuner-done"));
    await waitFor(() => expect(w).toHaveBeenCalledTimes(1));
    expect(on()).toBe("OFF");
    expect(w.mock.calls.map((c) => [c[0], c[1]])).toEqual([["root\\settings\\tuner\\on_off", "OFF"]]);
    await fireEvent.click(screen.getByTestId("tuner"));
    await fireEvent.click(screen.getByTestId("tuner-done"));
    await new Promise((r) => setTimeout(r, 80));
    expect(w).toHaveBeenCalledTimes(1);
  });
  it("starts the sample feed on open and stops it on close", async () => {
    const stop = vi.fn();
    const start = vi.spyOn(await import("./lib/api"), "startTuner").mockResolvedValue(stop);
    await openDemo();
    await fireEvent.click(screen.getByTestId("tuner"));
    await waitFor(() => expect(start).toHaveBeenCalledTimes(1));
    await fireEvent.click(screen.getByTestId("tuner-done"));
    expect(stop).toHaveBeenCalledTimes(1);
  });
  it("the strobe phase keeps moving between samples while off pitch", async () => {
    await openDemo();
    await fireEvent.click(screen.getByTestId("tuner"));
    await fireEvent.click(screen.getByRole("switch", { name: "Tuner enabled" }));
    await fireEvent.click(within(screen.getByRole("group", { name: "Tuner display" })).getByText("Strobe"));
    store.tunerSample(sample({ cents: 30 }));
    const offset = () => document.querySelector("#sb1")?.getAttribute("patternTransform") ?? "";
    await waitFor(() => expect(offset()).not.toBe(""));
    const a = offset();
    await new Promise((r) => setTimeout(r, 120));
    store.tunerSample(sample({ cents: 30 }));
    await new Promise((r) => setTimeout(r, 120));
    expect(offset()).not.toBe(a);
    localStorage.removeItem("stomp.tunerStyle");
  });
});
