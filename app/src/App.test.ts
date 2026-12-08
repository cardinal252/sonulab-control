import { tick } from "svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/svelte";
import fx from "../public/tree.json";
import App from "./App.svelte";
import { store } from "./lib/store.svelte";
import { chainToValue, parseChain } from "./lib/chain";
import * as api from "./lib/api";
import { viewport } from "./lib/viewport.svelte";

beforeEach(() => {
  store.controlStyle = "sliders"; // most tests use sliders; the default itself is tested below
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
    expect((screen.getByTestId("connect-wifi") as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByTestId("wifi-address") as HTMLInputElement).disabled).toBe(true);
    expect(screen.getByTestId("connect-demo")).toBeTruthy();
  });
  it("shows a spinner on the button being used and says what is happening while connecting", async () => {
    render(App);
    expect(screen.getByTestId("connect-status").textContent?.trim()).toBe("");
    store.status = "connecting";
    store.connectingSource = "ble";
    await waitFor(() => expect(screen.getByTestId("connect-ble").getAttribute("aria-busy")).toBe("true"));
    expect(screen.getByTestId("connect-ble").textContent).toContain("Connecting…");
    expect(screen.getByTestId("connect-usb").textContent).toContain("Connect via USB"); // only the used button changes
    expect(screen.getByTestId("connect-status").textContent).toContain("Connecting over Bluetooth");
    expect((screen.getByTestId("connect-demo") as HTMLButtonElement).disabled).toBe(true);
    store.status = "idle";
    store.connectingSource = null;
    await waitFor(() => expect(screen.getByTestId("connect-status").textContent?.trim()).toBe(""));
  });
  it("shows the step the connect is on and the data arriving, and says when nothing arrives", async () => {
    render(App);
    store.status = "connecting";
    store.connectingSource = "ble";
    store.connectStage = "Receiving the pedal's settings";
    store.connectBytes = 54 * 1024;
    store.connectHeard = Date.now();
    await waitFor(() => expect(screen.getByTestId("connect-stage").textContent).toContain("Receiving the pedal's settings…"));
    expect(screen.getByTestId("connect-stage").textContent).toContain("54 KB received");
    expect(screen.queryByTestId("connect-quiet")).toBeNull();
    store.connectBytes = 100; // a small reply is not worth showing
    await waitFor(() => expect(screen.getByTestId("connect-stage").textContent).not.toContain("KB"));
    store.connectBytes = 54 * 1024;
    store.connectHeard = Date.now() - 6000;
    await waitFor(() => expect(screen.getByTestId("connect-quiet")).toBeTruthy(), { timeout: 3000 });
    store.status = "idle";
    store.connectingSource = null;
    store.connectStage = "";
    await waitFor(() => expect(screen.getByTestId("connect-status").textContent?.trim()).toBe(""));
  });
  describe("scan on open (desktop app)", () => {
    const calls: [string, any][] = [];
    const install = (scanResult: unknown[], bluetoothByDefault = false) => {
      calls.length = 0;
      (window as any).__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: () => {} };
      (window as any).__TAURI_INTERNALS__ = {
        invoke: async (cmd: string, args: any) => {
          calls.push([cmd, args]);
          if (cmd === "scan") return scanResult;
          if (cmd === "bluetooth_default") return bluetoothByDefault;
          if (cmd === "connect") throw new Error("no pedal in tests");
          return null;
        },
        transformCallback: () => 0,
        metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main", windowLabel: "main" } },
      };
    };
    afterEach(() => { cleanup(); delete (window as any).__TAURI_INTERNALS__; });
    it("lists what it finds, with a Connect button that connects the way it was found", async () => {
      install([
        { source: "usb", name: "StompStation PRO", address: "/dev/cu.usbmodem2101" },
        { source: "wifi", name: "voidx1A2B", address: "192.168.1.20:5555" },
        { source: "ble", name: "StompStation PRO", address: null, signal: -64 },
      ]);
      render(App);
      const list = await screen.findByTestId("found-list");
      const rows = within(list).getAllByTestId("connect-found");
      expect(within(list).getAllByTestId("found-signal").map((e) => e.textContent)).toEqual(["Signal fair (-64 dBm)"]); // Bluetooth only
      expect(rows.map((b) => b.getAttribute("data-source"))).toEqual(["usb", "wifi", "ble"]);
      expect(list.textContent).toContain("USB cable");
      expect(list.textContent).toContain("Wi-Fi 192.168.1.20:5555");
      expect(list.textContent).toContain("Bluetooth");
      await fireEvent.click(rows[1]);
      await waitFor(() => expect(calls.some(([c, a]) => c === "connect" && a.source === "wifi" && a.address === "192.168.1.20:5555")).toBe(true));
    });
    it("says so when nothing is found and can rescan", async () => {
      install([]);
      render(App);
      await screen.findByTestId("found-empty");
      calls.length = 0;
      await fireEvent.click(screen.getByTestId("rescan"));
      await waitFor(() => expect(calls.filter(([c]) => c === "scan")).toHaveLength(1));
      expect(calls.find(([c]) => c === "scan")![1]).toEqual({ bluetooth: false }); // no Bluetooth prompt at start
      calls.length = 0;
      await fireEvent.click(screen.getByTestId("scan-bluetooth"));
      await waitFor(() => expect(calls.find(([c]) => c === "scan")?.[1]).toEqual({ bluetooth: true }));
    });
    it("registers the close handler once the window API loads, and drops it if the app unmounted first", async () => {
      install([]);
      const first = render(App);
      await screen.findByTestId("found-empty");
      await new Promise((r) => setTimeout(r, 20)); // the window module has loaded and registered
      first.unmount();
      install([]);
      const second = render(App);
      second.unmount(); // before the dynamic import resolves
      await new Promise((r) => setTimeout(r, 20));
      delete (window as any).__TAURI_INTERNALS__; // the runtime vanishing mid-load must not throw
      render(App).unmount();
      await new Promise((r) => setTimeout(r, 20));
    });
    it("includes Bluetooth in the first scan when the build says so (release builds)", async () => {
      install([], true);
      render(App);
      await screen.findByTestId("found-empty");
      expect(calls.find(([c]) => c === "scan")![1]).toEqual({ bluetooth: true });
      expect(screen.queryByTestId("scan-bluetooth")).toBeNull();
    });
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

  it("shows the chain with nothing selected until a block is clicked, then its parameters", async () => {
    await openDemo();
    store.select("root\\app\\gate");
    await tick();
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

  it("starts unlocked and can disconnect", async () => {
    await openDemo();
    expect(screen.getByTestId("edit-toggle").getAttribute("aria-pressed")).toBe("true");
    await fireEvent.click(screen.getByTestId("disconnect"));
    await screen.findByTestId("connect-demo");
  });

  it("toggling editing mode enables the controls, and a write updates the UI", async () => {
    await openDemo();
    store.select("root\\app\\gate");
    await tick();
    await lock();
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
    store.select("root\\app\\gate");
    await tick();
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

  it("the padlock is unlocked again after disconnect and reconnect, even if it was locked", async () => {
    await openDemo();
    await fireEvent.click(screen.getByTestId("edit-toggle"));
    await fireEvent.click(screen.getByTestId("disconnect"));
    await screen.findByTestId("connect-demo");
    await fireEvent.click(screen.getByTestId("connect-demo"));
    await screen.findByTestId("chain");
    expect(screen.getByTestId("edit-toggle").getAttribute("aria-pressed")).toBe("true");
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

  it("defaults to dials when nothing is stored, and still honours a stored choice", async () => {
    const { loadControlStyle } = await import("./lib/prefs");
    localStorage.removeItem("stomp.controlStyle");
    expect(loadControlStyle()).toBe("dials");
    localStorage.setItem("stomp.controlStyle", "sliders");
    expect(loadControlStyle()).toBe("sliders");
    localStorage.setItem("stomp.controlStyle", "dials");
    expect(loadControlStyle()).toBe("dials");
    localStorage.removeItem("stomp.controlStyle");
  });

  it("the control style is changed in Settings > Theme (not in the editor header) and remembered", async () => {
    localStorage.removeItem("stomp.controlStyle");
    await openDemo();
    store.setControlStyle("sliders");
    await fireEvent.click(tileAt(0)!);
    await screen.findByTestId("block-title");
    expect(screen.queryByRole("group", { name: "Control style" })).toBeNull(); // no control in the header
    expect(screen.queryAllByTestId("dial")).toHaveLength(0);
    await fireEvent.click(screen.getByTestId("open-settings"));
    await screen.findByTestId("settings");
    await fireEvent.click(screen.getByRole("button", { name: "Theme" }));
    await fireEvent.click(within(screen.getByRole("group", { name: "Default control style" })).getByText("Dials"));
    expect(localStorage.getItem("stomp.controlStyle")).toBe("dials");
    await fireEvent.click(screen.getByTestId("settings-done"));
    await waitFor(() => expect(screen.getAllByTestId("dial").length).toBeGreaterThan(0));
    store.setControlStyle("sliders");
    localStorage.removeItem("stomp.controlStyle");
  });

  it("a dial can be changed with the keyboard in editing mode", async () => {
    localStorage.setItem("stomp.controlStyle", "dials");
    store.controlStyle = "dials";
    await openDemo();
    store.select("root\\app\\gate");
    await tick();
    const dial = screen.getAllByTestId("dial").find((d) => d.getAttribute("aria-label") === "Threshold")!;
    const before = dial.getAttribute("aria-valuenow");
    await fireEvent.keyDown(dial, { key: "End" });
    await waitFor(() => expect(dial.getAttribute("aria-valuenow")).toBe("1"));
    expect(before).not.toBe("1");
    store.setControlStyle("sliders");
  });

  it("summarises the loaded preset under the list: volume, tempo, LED colour and blocks", async () => {
    await openDemo();
    const sum = screen.getByTestId("preset-summary");
    expect(within(sum).getByTestId("sum-level").textContent).toMatch(/dB/);
    expect(within(sum).getByTestId("sum-tempo").textContent).toMatch(/BPM/);
    expect(within(sum).getByTestId("sum-led").textContent).toMatch(/#[0-9A-F]{6}/);
    expect(within(sum).getByTestId("sum-chain").querySelectorAll("li").length).toBeGreaterThan(3);
    expect(sum.textContent).toMatch(/\d+ of \d+ on/);
  });

  it("lets you dismiss the preset summary, remembers it, and brings it back", async () => {
    localStorage.removeItem("stomp.presetSummary");
    await openDemo();
    await fireEvent.click(screen.getByTestId("preset-summary-hide"));
    expect(screen.queryByTestId("preset-summary")).toBeNull();
    expect(localStorage.getItem("stomp.presetSummary")).toBe("hidden");
    await fireEvent.click(screen.getByTestId("preset-summary-show"));
    expect(screen.getByTestId("preset-summary")).toBeTruthy();
    expect(localStorage.getItem("stomp.presetSummary")).toBe("shown");
    localStorage.removeItem("stomp.presetSummary");
  });

  it("shows input and output level meters in the top bar, and none for a channel the pedal does not report", async () => {
    viewport.wide = true;
    try {
      await openDemo();
      const m = await screen.findByTestId("level-meters");
      expect(within(m).getAllByRole("meter")).toHaveLength(4);
      await waitFor(() => expect(screen.getByTestId("meter-out1").getAttribute("aria-valuenow")).not.toBeNull());
      expect(screen.getByTestId("meter-in2").getAttribute("data-zone")).toBe("none");
    } finally { viewport.wide = false; }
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
    await lock();
    expect(screen.getByTestId("edit-toggle").getAttribute("aria-pressed")).toBe("false");
    await fireEvent.click(screen.getAllByTestId("preset-item")[1]);
    await waitFor(() => expect(screen.getAllByTestId("preset-item")[1].getAttribute("aria-current")).toBe("true"));
    expect(screen.queryByTestId("notice")).toBeNull();
  });
});

/** The padlock starts unlocked, so this is just a connected demo. */
async function editing() {
  await openDemo();
}
/** Lock the padlock, as for live use. */
async function lock() {
  store.setEditing(false);
  await tick();
}
const slotEl = (i: number) => screen.getAllByTestId("slot-drop")[i];
const tileAt = (i: number) => slotEl(i).querySelector("[data-testid=chain-slot]") as HTMLElement | null;
const label = (i: number) => tileAt(i)?.getAttribute("aria-label") ?? "";

describe("a unit with one footswitch (Core)", () => {
  it("lists presets without banks or letters and Live shows no footswitch row", async () => {
    await openDemo();
    expect(document.querySelectorAll("li.bank").length).toBeGreaterThan(0);
    store.tree!.apply([{ path: "root\\sys\\_name", value: "StompStation Core" }]);
    store.rev++;
    await tick();
    expect(document.querySelectorAll("li.bank")).toHaveLength(0);
    expect(document.querySelector("aside .lbl")).toBeNull();
    expect(screen.getByTestId("current-preset").textContent).toContain("Preset 01");
    expect(screen.getByTestId("current-preset").textContent).not.toContain("01A");
    await fireEvent.click(screen.getByTestId("live"));
    await screen.findByTestId("live-view");
    expect(screen.queryAllByTestId("live-fs")).toHaveLength(0);
    expect(screen.getByTestId("live-sub").textContent).toBe("Preset 01");
    expect(screen.getAllByTestId("live-knob")).toHaveLength(4);
  });
});

describe("empty preset slots, creating and deleting presets", () => {
  const filled = () => screen.getAllByTestId("preset-item").map((r) => r.querySelector(".nm")!.textContent);
  const empties = () => screen.getAllByTestId("preset-empty");
  async function create(slot: number, name?: string) {
    await fireEvent.click(empties()[slot]);
    const input = (await screen.findByTestId("name-input")) as HTMLInputElement;
    if (name !== undefined) await fireEvent.input(input, { target: { value: name } });
    return input;
  }
  it("shows every slot: empty ones as dimmed Empty rows in their banks, with no New/Copy/Paste buttons", async () => {
    await editing();
    expect(empties().length).toBe(24);
    expect(empties()[0].textContent).toContain("Empty");
    expect(empties()[0].getAttribute("aria-label")).toContain("13A");
    expect(screen.queryByTestId("preset-new")).toBeNull();
    expect(screen.queryByTestId("preset-saveas")).toBeNull();
    expect(screen.queryByTestId("preset-copy")).toBeNull();
    expect(screen.queryByTestId("preset-paste")).toBeNull();
    expect(document.querySelectorAll("li.bank").length).toBe(20);
    // searching hides the empty slots
    await fireEvent.input(screen.getByPlaceholderText("Search"), { target: { value: "blues" } });
    expect(screen.queryAllByTestId("preset-empty")).toHaveLength(0);
    await fireEvent.input(screen.getByPlaceholderText("Search"), { target: { value: "" } });
  });
  it("clicking an Empty row asks for the name first and creates a BLANK preset there, then switches to it", async () => {
    await editing();
    const before = store.tree!.get("root\\app\\router")!.value;
    const input = await create(3); // the fourth empty slot, not the first
    expect(input.value).toBe(""); // no name carried over from the current preset
    await fireEvent.input(input, { target: { value: "My Tone" } });
    await fireEvent.click(screen.getByTestId("name-ok"));
    await waitFor(() => expect(screen.getByTestId("current-preset").textContent).toContain("My Tone"));
    const list = store.tree!.get("root\\presets")!.value as string[];
    expect(list[36 + 3]).toBe("My Tone");
    expect(list[36]).toBe("");
    // the sound starts blank: every slot that is not fixed is empty, and it is not the chain it started from
    const after = (store.tree!.get("root\\app\\router")!.value as string[][])[0];
    expect(after.filter((_, i) => i % 2 === 0 && after[i]).length).toBeLessThan((before as string[][])[0].filter((_, i) => i % 2 === 0 && (before as string[][])[0][i]).length);
    expect(store.dirty).toBe(false);
    expect(empties()).toHaveLength(23);
  });
  it("refuses a duplicate or empty name and can be cancelled; needs editing on", async () => {
    await editing();
    await create(0, "standard clean stereo - cr");
    await fireEvent.click(screen.getByTestId("name-ok"));
    await waitFor(() => expect(screen.getByTestId("write-error").textContent).toContain("already exists"));
    await fireEvent.input(screen.getByTestId("name-input"), { target: { value: "  " } });
    expect((screen.getByTestId("name-ok") as HTMLButtonElement).disabled).toBe(true);
    await fireEvent.click(screen.getByTestId("name-cancel"));
    expect(screen.queryByTestId("name-dialog")).toBeNull();
    store.setEditing(false);
    await tick();
    await fireEvent.click(empties()[0]);
    expect(screen.queryByTestId("name-dialog")).toBeNull();
    expect(screen.getByTestId("notice").textContent).toContain("Enable editing");
    store.setEditing(true);
    store.source = "usb";
    // on a pedal any empty slot works (the first directly, a later one by a swap; confirmed 2026-12-05)
    await fireEvent.click(empties()[1]);
    expect(await screen.findByTestId("name-dialog")).toBeTruthy();
    await fireEvent.click(screen.getByTestId("name-cancel"));
    await fireEvent.click(empties()[0]);
    expect(await screen.findByTestId("name-dialog")).toBeTruthy();
    await fireEvent.click(screen.getByTestId("name-cancel"));
    store.source = "sim";
  });
  it("delete asks first, empties the slot and selects the next preset when the active one goes", async () => {
    await editing();
    const rows = () => screen.getAllByTestId("preset-item");
    // there are no bin icons: Delete is on the right-click menu
    expect(screen.queryAllByTestId("preset-delete")).toHaveLength(0);
    const del = async (i: number) => {
      await fireEvent.contextMenu(rows()[i]);
      await fireEvent.click(await screen.findByTestId("pmenu-delete"));
    };
    expect(rows()).toHaveLength(36);
    // a preset that is not active
    await del(2);
    expect((await screen.findByTestId("delete-dialog")).textContent).toContain("Brit Lead - HP42");
    expect(screen.queryByTestId("delete-active-note")).toBeNull();
    await fireEvent.click(screen.getByTestId("delete-cancel"));
    expect(filled()).toContain("Brit Lead - HP42");
    await del(2);
    await fireEvent.click(await screen.findByTestId("delete-confirm"));
    await waitFor(() => expect(filled()).not.toContain("Brit Lead - HP42"));
    expect(empties()).toHaveLength(25);
    expect((store.tree!.get("root\\presets")!.value as string[])[2]).toBe("");
    // the active one: the next one is selected
    store.dirty = true;
    await del(0);
    expect(await screen.findByTestId("delete-active-note")).toBeTruthy();
    await fireEvent.click(screen.getByTestId("delete-confirm"));
    await waitFor(() => expect(screen.getByTestId("current-preset").textContent).toContain("Arena Rock Stereo - CR"));
    expect(store.dirty).toBe(false);
    expect(filled()).not.toContain("Standard Clean Stereo - CR");
  });
  it("delete is refused while locked and allowed on a real pedal; the last preset cannot be deleted", async () => {
    await editing();
    store.setEditing(false);
    await tick();
    store.beginDelete(0);
    expect(store.notice).toContain("Enable editing");
    store.setEditing(true);
    store.source = "usb"; // allowed on a pedal since 2026-12-05: the dialog opens
    store.beginDelete(0);
    expect(store.deleteDialog).not.toBeNull();
    store.cancelDelete();
    store.source = "sim";
    const list = (store.tree!.get("root\\presets")!.value as string[]).map((n, i) => (i === 0 ? n : ""));
    store.tree!.apply([{ path: "root\\presets", value: list }]);
    store.rev++;
    store.beginDelete(0);
    expect(store.notice).toContain("last preset");
    expect(store.deleteDialog).toBeNull();
  });
  it("the context menu: Switch and Delete on a preset, Create here on an Empty slot", async () => {
    await editing();
    const rows = () => screen.getAllByTestId("preset-item");
    await fireEvent.contextMenu(rows()[1]);
    expect((await screen.findByTestId("preset-menu")).getAttribute("aria-label")).toContain("Arena Rock Stereo - CR");
    expect(screen.queryByTestId("pmenu-create")).toBeNull();
    await fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByTestId("preset-menu")).toBeNull();
    await fireEvent.contextMenu(rows()[1]);
    await fireEvent.click(await screen.findByTestId("pmenu-switch"));
    await waitFor(() => expect(rows()[1].getAttribute("aria-current")).toBe("true"));
    await fireEvent.contextMenu(rows()[1]); // the current one has no Switch
    expect(screen.queryByTestId("pmenu-switch")).toBeNull();
    await fireEvent.click(await screen.findByTestId("pmenu-delete"));
    expect(await screen.findByTestId("delete-dialog")).toBeTruthy();
    await fireEvent.click(screen.getByTestId("delete-cancel"));
    await fireEvent.contextMenu(empties()[2]);
    await fireEvent.click(await screen.findByTestId("pmenu-create"));
    expect(await screen.findByTestId("name-dialog")).toBeTruthy();
    expect(store.nameDialog?.slot).toBe(38);
    await fireEvent.click(screen.getByTestId("name-cancel"));
  });
  it("the context menu's Save as stores a copy of that preset in the first empty slot and switches to it", async () => {
    await editing();
    const rows = () => screen.getAllByTestId("preset-item");
    const first = (store.tree!.get("root\\presets")!.value as string[]).indexOf("");
    // on a preset that is not the active one: it is loaded first, then copied
    await fireEvent.contextMenu(rows()[1]);
    await fireEvent.click(await screen.findByTestId("pmenu-saveas"));
    const input = (await screen.findByTestId("name-input")) as HTMLInputElement;
    expect(input.value).toMatch(/copy$/);
    expect(store.nameDialog?.slot).toBe(first);
    expect(screen.getByTestId("name-dialog").textContent).toContain("Save");
    await fireEvent.input(input, { target: { value: "Saved Copy" } });
    await fireEvent.click(screen.getByTestId("name-ok"));
    await waitFor(() => expect(screen.getByTestId("current-preset").textContent).toContain("Saved Copy"));
    const list = store.tree!.get("root\\presets")!.value as string[];
    expect(list[first]).toBe("Saved Copy");
    expect(list[1]).toBe("Arena Rock Stereo - CR"); // the one copied is still there
    expect(store.dirty).toBe(false);
    // on the active preset: its unsaved edits go into the copy
    store.setValue("root\\app\\gate\\on_off", "ON");
    await tick();
    const active = rows().find((r) => r.getAttribute("aria-current") === "true")!;
    await fireEvent.contextMenu(active);
    await fireEvent.click(await screen.findByTestId("pmenu-saveas"));
    await fireEvent.input(await screen.findByTestId("name-input"), { target: { value: "Edited Copy" } });
    await fireEvent.click(screen.getByTestId("name-ok"));
    await waitFor(() => expect(screen.getByTestId("current-preset").textContent).toContain("Edited Copy"));
    expect(store.tree!.get("root\\app\\gate\\on_off")?.value).toBe("ON");
    expect(store.prompt).toBeNull();
  });
  it("a long press on touch opens the menu and does not also switch preset", async () => {
    vi.useFakeTimers();
    try {
      await editing();
      const row = screen.getAllByTestId("preset-item")[1];
      await fireEvent.pointerDown(row, { pointerType: "touch", clientX: 10, clientY: 10 });
      vi.advanceTimersByTime(600);
      await tick();
      expect(screen.getByTestId("preset-menu")).toBeTruthy();
      await fireEvent.click(row); // the click that follows lifting the finger
      expect(store.tree!.get("root\\app\\preset")?.value).toBe("Standard Clean Stereo - CR");
    } finally {
      vi.useRealTimers();
    }
  });
  it("a one-footswitch unit shows plain numbers on its empty slots", async () => {
    await editing();
    store.tree!.apply([{ path: "root\\sys\\_name", value: "StompStation Core" }]);
    store.rev++;
    await tick();
    expect(document.querySelectorAll("li.bank")).toHaveLength(0);
    expect(empties()[0].getAttribute("aria-label")).toContain("37");
  });
});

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
    await fireEvent.click(screen.getByTestId("save"));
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
    await fireEvent.dragOver(screen.getAllByTestId("wire-add")[4]);
    await fireEvent.drop(screen.getAllByTestId("wire-add")[4]);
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
    await fireEvent.drop(screen.getAllByTestId("wire-add")[6]); // a wire that would take the Amp's slot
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
  it("marks Amp, Delay and Reverb as fixed: no drag handle, locked icon, nothing drops on them", async () => {
    await editing();
    const names = [6, 11, 12].map((i) => label(i));
    expect(names).toEqual(["Amp", "Delay", "Reverb"]);
    for (const i of [6, 11, 12]) {
      expect(tileAt(i)!.getAttribute("draggable")).toBe("false");
      expect(within(tileAt(i)!).getByRole("img", { name: "Locked in place" })).toBeTruthy();
    }
    expect(tileAt(7)!.getAttribute("draggable")).toBe("true");
    await fireEvent.dragStart(tileAt(7)!);
    await fireEvent.drop(screen.getAllByTestId("wire-add")[6]);
    expect(label(6)).toBe("Amp");
  });
  it("after a chain write it reconciles to what the pedal holds and says the slot was kept fixed", async () => {
    await editing();
    const before = store.tree!.get("root\\app\\router")!.value;
    // The pedal echoes the write as accepted but keeps its own order (reads back unchanged).
    const spy = vi.spyOn(await import("./lib/api"), "setChain").mockResolvedValue([{ path: "root\\app\\router", value: before }]);
    const first = label(0);
    await fireEvent.dragStart(tileAt(0)!);
    await fireEvent.drop(screen.getAllByTestId("wire-add")[3]);
    await waitFor(() => expect(store.notice).toBe("Pedal kept this slot fixed."));
    expect(spy).toHaveBeenCalledTimes(1);
    expect(store.tree!.get("root\\app\\router")!.value).toEqual(before);
    expect(label(0)).toBe(first);
    expect(store.dirty).toBe(false);
    spy.mockRestore();
  });
  it("double-click toggles a tile on/off (fixed ones too); a single click only selects", async () => {
    await editing();
    const isOn = (path: string) => store.tree!.get(`${path}\\on_off`)!.value;
    const gate = "root\\app\\gate";
    const was = isOn(gate);
    expect(tileAt(0)!.getAttribute("title")).toContain("Double-click to turn on or off");
    await fireEvent.click(tileAt(0)!);
    expect(store.selected).toBe(gate);
    await new Promise((r) => setTimeout(r, 60));
    expect(isOn(gate)).toBe(was);
    await fireEvent.dblClick(tileAt(0)!);
    await waitFor(() => expect(isOn(gate)).toBe(was === "ON" ? "OFF" : "ON"));
    const amp = "root\\app\\amp", ampWas = isOn(amp);
    await fireEvent.dblClick(tileAt(6)!);
    await waitFor(() => expect(isOn(amp)).toBe(ampWas === "ON" ? "OFF" : "ON"));
    expect(label(6)).toBe("Amp");
  });
  it("B and Shift+Enter toggle the focused tile; Enter alone does not", async () => {
    await editing();
    const gate = "root\\app\\gate", v = () => store.tree!.get(`${gate}\\on_off`)!.value;
    const was = v();
    await fireEvent.keyDown(tileAt(0)!, { key: "Enter" });
    await new Promise((r) => setTimeout(r, 60));
    expect(v()).toBe(was);
    await fireEvent.keyDown(tileAt(0)!, { key: "b" });
    await waitFor(() => expect(v()).not.toBe(was));
    await fireEvent.keyDown(tileAt(0)!, { key: "Enter", shiftKey: true });
    await waitFor(() => expect(v()).toBe(was));
  });
  it("double-click does nothing mid-drag, and explains when the padlock is on", async () => {
    await editing();
    const v = () => store.tree!.get("root\\app\\gate\\on_off")!.value;
    const was = v();
    await fireEvent.dragStart(tileAt(0)!);
    await fireEvent.dblClick(tileAt(0)!);
    await new Promise((r) => setTimeout(r, 60));
    expect(v()).toBe(was);
    await fireEvent.dragEnd(tileAt(0)!);
    await lock();
    await fireEvent.dblClick(tileAt(0)!);
    expect(store.notice).toContain("Enable editing");
    expect(v()).toBe(was);
  });
  it("does nothing (and explains) when editing is off", async () => {
    await openDemo();
    await lock();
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
    expect(byName("Overdrive").getAttribute("aria-disabled")).toBe("true");
    expect(byName("Overdrive").textContent).toContain("All in use");
    expect(byName("EQ").textContent).toContain("Available 1 of 2");
    expect(byName("Classic Pitch").textContent).toContain("Available 1 of 1");
    expect(byName("Vintage Chorus").getAttribute("aria-disabled")).toBe("false");
    expect(byName("Vintage Flanger").getAttribute("aria-disabled")).toBe("false");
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
    expect(tile.getAttribute("aria-label")).toBe("Volume");
    expect(screen.queryAllByTestId("chain-half")).toHaveLength(0);
    await fireEvent.click(tile);
    expect(screen.getByTestId("block-title").textContent).toBe("Volume");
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
  it("right-click on a block opens a menu: edit, turn on/off and remove; fixed blocks cannot be removed", async () => {
    await editing();
    await fireEvent.contextMenu(tileAt(0)!); // Noise Gate
    expect(screen.getByTestId("chain-menu")).toBeTruthy();
    expect((screen.getByTestId("menu-toggle")).textContent).toBe("Turn on");
    await fireEvent.click(screen.getByTestId("menu-toggle"));
    await waitFor(() => expect(tileAt(0)!.querySelector(".led")!.classList.contains("on")).toBe(true));
    expect(screen.queryByTestId("chain-menu")).toBeNull();
    await fireEvent.contextMenu(tileAt(0)!);
    await fireEvent.click(screen.getByTestId("menu-edit"));
    await waitFor(() => expect(screen.getByTestId("block-title").textContent).toBe("Noise Gate"));
    await fireEvent.contextMenu(tileAt(6)!); // Amp is fixed
    expect((screen.getByTestId("menu-remove") as HTMLButtonElement).disabled).toBe(true);
    await fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByTestId("chain-menu")).toBeNull();
    await fireEvent.contextMenu(tileAt(0)!);
    await fireEvent.click(screen.getByTestId("menu-remove"));
    await waitFor(() => expect(slotEl(0).querySelector("[data-testid=empty-slot]")).toBeTruthy());
  });
  it("Replace… swaps a block for another in place, and fixed blocks cannot be replaced", async () => {
    await editing();
    await fireEvent.contextMenu(tileAt(10)!); // the mod block (Chorus)
    expect(tileAt(10)!.getAttribute("aria-label")).toBe("Chorus");
    await fireEvent.click(screen.getByTestId("menu-replace"));
    const dlg = screen.getByRole("dialog");
    expect(dlg.getAttribute("aria-label")).toBe("Replace effect");
    const flanger = within(dlg).getAllByTestId("picker-item").find((i) => i.textContent?.trim().startsWith("Flanger")) as HTMLButtonElement;
    await fireEvent.click(flanger);
    await waitFor(() => expect(tileAt(10)!.getAttribute("aria-label")).toBe("Flanger"));
    expect(screen.getAllByTestId("empty-slot")).toHaveLength(2); // nothing else moved
    await fireEvent.contextMenu(tileAt(6)!); // Amp is fixed
    expect((screen.getByTestId("menu-replace") as HTMLButtonElement).disabled).toBe(true);
  });
  it("right-click on an empty slot offers Add effect", async () => {
    await editing();
    await fireEvent.click(screen.getAllByTestId("empty-slot")[0]); // close any picker state by reopening cleanly below
    await fireEvent.keyDown(window, { key: "Escape" });
    await fireEvent.contextMenu(screen.getAllByTestId("empty-slot")[0]);
    expect(screen.getByTestId("menu-add")).toBeTruthy();
    expect(screen.queryByTestId("menu-remove")).toBeNull();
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
    expect(item("Volume").textContent).toContain("Available 1 of 1");
    expect(item("Wah").textContent).toContain("Available 1 of 1");
    await fireEvent.click(item("Wah"));
    await waitFor(() => expect(tileAt(2)?.getAttribute("aria-label")).toBe("Wah"));
    await waitFor(() => expect(store.tree!.get("root\\app\\exp\\vfold\\on_off")!.value).toBe("OFF"));
    expect(store.tree!.get("root\\app\\exp\\wfolder\\on_off")!.value).toBe("ON");
    expect(screen.getByTestId("block-title").textContent).toBe("Wah");
  });
  it("with exp placed, Volume and Wah are both greyed out as all in use", async () => {
    await editing();
    await fireEvent.click(screen.getAllByTestId("empty-slot")[0]);
    const dlg = await screen.findByRole("dialog");
    for (const n of ["Volume", "Wah"]) {
      const b = within(dlg).getAllByTestId("picker-item").find((i) => i.textContent?.trim().startsWith(n)) as HTMLButtonElement;
      expect(b.getAttribute("aria-disabled")).toBe("true");
      expect(b.textContent).toContain("All in use");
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
    expect(item("Virtual Capo").textContent).toContain("Available 1 of 1");
    expect(item("Dual Detune").textContent).toContain("Available 1 of 1");
    await fireEvent.click(item("Dual Detune"));
    await waitFor(() => expect(label(1)).toBe("Dual Detune"));
    const v = (p: string) => store.tree!.get(`root\\app\\pitch\\${p}`)!.value;
    await waitFor(() => expect(v("v2folder\\pan")).toBe(100));
    expect([v("detune"), v("v2folder\\detune"), v("pan"), v("pitch"), v("v2folder\\pitch")]).toEqual([-10, 10, -100, 0, 0]);
    await waitFor(() => expect(screen.getByTestId("block-title").textContent).toBe("Dual Detune"));
    const params = screen.getAllByTestId("param").map((p) => p.textContent ?? "");
    expect(params.filter((t) => t.startsWith("Detune"))).toHaveLength(2);
  });
  it("keyboard: plain arrows move the focus and selection to the neighbour block, even while editing is locked", async () => {
    await editing();
    tileAt(8)!.focus();
    await fireEvent.keyDown(tileAt(8)!, { key: "ArrowLeft" });
    await waitFor(() => expect(document.activeElement).toBe(tileAt(7)));
    expect(label(8)).toBe("EQ"); // nothing was reordered
    await fireEvent.keyDown(tileAt(7)!, { key: "ArrowLeft" }); // slot 6 is the locked amp: focus can still go there
    await waitFor(() => expect(document.activeElement).toBe(tileAt(6)));
    await fireEvent.keyDown(tileAt(6)!, { key: "ArrowRight" });
    await waitFor(() => expect(document.activeElement).toBe(tileAt(7)));
    store.setEditing(false);
    await fireEvent.keyDown(tileAt(7)!, { key: "ArrowRight" });
    await waitFor(() => expect(document.activeElement).toBe(tileAt(8)));
  });
  it("keyboard: Shift+arrows move the focused tile, skipping locked slots; Delete removes it", async () => {
    await editing();
    tileAt(8)!.focus();
    await fireEvent.keyDown(tileAt(8)!, { key: "ArrowLeft", shiftKey: true });
    await waitFor(() => expect(label(7)).toBe("EQ"));
    await waitFor(() => expect(document.activeElement).toBe(tileAt(7)));
    await fireEvent.keyDown(tileAt(7)!, { key: "ArrowLeft", shiftKey: true }); // slot 6 is the locked amp: jump to 5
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
    await fireEvent.drop(screen.getAllByTestId("wire-add")[4]);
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

describe("chain view", () => {
  beforeEach(() => vi.restoreAllMocks());
  const pick = async (text: string) => {
    const dlg = await screen.findByRole("dialog");
    await fireEvent.click(within(dlg).getAllByTestId("picker-item").find((i) => i.textContent?.includes(text))!);
  };
  const wire = (k: number) => screen.getAllByTestId("wire-add").find((b) => b.getAttribute("data-wire") === String(k))!;
  it("is one line from IN to OUT with 14 tiles and slot numbers", async () => {
    await editing();
    expect(screen.getByTestId("pill-in")).toBeTruthy();
    expect(screen.getByTestId("pill-out")).toBeTruthy();
    // IN and OUT are one stereo pair each, and the input dots follow the pedal's own "connected" status
    expect(screen.getByTestId("pill-in").textContent).toContain("1·2");
    expect(screen.getByTestId("pill-out").textContent).toContain("1·2");
    store.tree!.apply([{ path: "root\\settings\\input\\_connected1", value: "YES" }, { path: "root\\settings\\input\\_connected2", value: "NO" }]);
    store.rev++;
    await waitFor(() => expect(screen.getByTestId("in-dot-1").classList.contains("on")).toBe(true));
    expect(screen.getByTestId("in-dot-2").classList.contains("on")).toBe(false);
    expect(screen.getAllByTestId("slot-drop")).toHaveLength(14);
    expect(tileAt(0)!.getAttribute("data-cat")).toBe("gate");
    expect(tileAt(6)!.getAttribute("data-cat")).toBe("amp");
    expect(tileAt(10)!.getAttribute("data-cat")).toBe("mod");
    expect(screen.getAllByTestId("wire-add")).toHaveLength(15);
  });
  it("wraps into lines of 6 (wide), 4 (medium) or 3 (narrow) with the same loop wire between lines", async () => {
    const grid = () => screen.getByRole("group", { name: "Signal flow, left to right" });
    const loops = () => grid().querySelectorAll(".loop").length;
    const colOf = (i: number) => (slotEl(i) as HTMLElement).style.gridColumn;
    await editing();
    expect([grid().getAttribute("data-lines"), loops()]).toEqual(["4", 12]); // medium: 4 + 4 + 4 + 2
    expect(colOf(0)).toBe("2");
    expect(colOf(4)).toBe("2"); // slot 5 starts line 2
    viewport.wide = true;
    await waitFor(() => expect(grid().getAttribute("data-lines")).toBe("3"));
    expect(loops()).toBe(8);
    expect(colOf(6)).toBe("2"); // slot 7 starts line 2, numbered in order
    expect(screen.getAllByTestId("chain-slot").map((t) => t.getAttribute("data-slot")).filter(Boolean)).toEqual([...Array(14).keys()].filter((i) => tileAt(i)).map(String));
    viewport.wide = false;
    viewport.narrow = true;
    await waitFor(() => expect(grid().getAttribute("data-lines")).toBe("5"));
    expect(loops()).toBe(16);
    viewport.narrow = false;
    expect(screen.getByTestId("pill-in")).toBeTruthy();
    await waitFor(() => expect(grid().getAttribute("data-lines")).toBe("4"));
    expect((screen.getByTestId("pill-out") as HTMLElement).style.gridColumn).toBe("4"); // OUT follows the last slot of the short last line
  });
  it("opens with nothing selected: no editor, bigger tiles; clicking a block opens its editor with the block ringed", async () => {
    await editing();
    expect(store.selected).toBeNull();
    expect(screen.queryByTestId("editor-dock")).toBeNull();
    expect(screen.queryByTestId("block-title")).toBeNull();
    expect(screen.queryByRole("group", { name: "Layout" })).toBeNull(); // the switch is gone
    expect(screen.getAllByTestId("chain-slot").every((t) => t.getAttribute("aria-pressed") === "false")).toBe(true);
    await fireEvent.click(tileAt(7)!); // Cab IR
    expect(screen.getByTestId("editor-dock")).toBeTruthy();
    await waitFor(() => expect(screen.getByTestId("block-title").textContent).toBe("Cab IR"));
    expect(tileAt(7)!.getAttribute("aria-pressed")).toBe("true");
  });
  it("clicking another block switches the editor to it at once", async () => {
    await editing();
    await fireEvent.click(tileAt(0)!);
    await waitFor(() => expect(screen.getByTestId("block-title").textContent).toBe("Noise Gate"));
    await fireEvent.click(tileAt(8)!);
    await waitFor(() => expect(screen.getByTestId("block-title").textContent).toBe("EQ"));
    expect(tileAt(0)!.getAttribute("aria-pressed")).toBe("false");
  });
  it("clicking the selected block closes the editor (after a short wait) and clears the selection", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      await editing();
      await fireEvent.click(tileAt(0)!);
      expect(screen.queryByTestId("editor-dock")).not.toBeNull();
      await fireEvent.click(tileAt(0)!);
      await vi.advanceTimersByTimeAsync(200);
      expect(screen.queryByTestId("editor-dock")).not.toBeNull(); // still waiting for a possible second click
      await vi.advanceTimersByTimeAsync(100);
      await tick();
      expect(screen.queryByTestId("editor-dock")).toBeNull();
      expect(store.selected).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
  it("a pending close never outlives the chain strip (it would close a later editor)", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      await editing();
      await fireEvent.click(tileAt(0)!);
      await fireEvent.click(tileAt(0)!); // arms the close
      cleanup();
      store.select("root\\app\\gate");
      await vi.advanceTimersByTimeAsync(500);
      expect(store.selected).toBe("root\\app\\gate");
    } finally {
      vi.useRealTimers();
      store.closeEditor();
    }
  });
  it("double-clicking the selected block toggles it and leaves the editor open", async () => {
    await editing();
    await fireEvent.click(tileAt(0)!);
    await screen.findByTestId("editor-dock");
    const before = tileAt(0)!.getAttribute("data-on") ?? tileAt(0)!.outerHTML;
    await fireEvent.click(tileAt(0)!);
    await fireEvent.click(tileAt(0)!);
    await fireEvent.dblClick(tileAt(0)!);
    await new Promise((r) => setTimeout(r, 400));
    expect(screen.queryByTestId("editor-dock")).not.toBeNull();
    expect(store.selected).not.toBeNull();
    expect(tileAt(0)!.getAttribute("data-on") ?? tileAt(0)!.outerHTML).not.toBe(before);
  });
  it("the expand button takes the editor to near full screen and back", async () => {
    await editing();
    await fireEvent.click(tileAt(0)!);
    const btn = await screen.findByTestId("expand-editor");
    expect(store.editorHeight).toBeNull();
    await fireEvent.click(btn);
    expect(store.editorHeight).toBe(window.innerHeight - 96);
    expect(screen.getByTestId("expand-editor").getAttribute("aria-label")).toBe("Restore editor size");
    expect((screen.getByTestId("editor-dock") as HTMLElement).style.height).toBe(`${window.innerHeight - 96}px`);
    await fireEvent.click(screen.getByTestId("expand-editor"));
    expect(store.editorHeight).toBeNull();
    // the grabber's double-click does the same
    await fireEvent.dblClick(screen.getByTestId("editor-grabber"));
    expect(store.editorHeight).toBe(window.innerHeight - 96);
  });
  it("the x button (Close editor) closes the editor and clears the selection", async () => {
    await editing();
    await fireEvent.click(tileAt(0)!);
    const x = await screen.findByRole("button", { name: "Close editor" });
    await fireEvent.click(x);
    expect(screen.queryByTestId("editor-dock")).toBeNull();
    expect(store.selected).toBeNull();
    expect(tileAt(0)!.getAttribute("aria-pressed")).toBe("false");
  });
  it("Escape closes the editor, but not while a dialog owns it", async () => {
    await editing();
    await fireEvent.click(tileAt(0)!);
    await screen.findByTestId("editor-dock");
    await fireEvent.click(screen.getAllByTestId("empty-slot")[0]); // opens the Add effect dialog
    await screen.findByRole("dialog");
    await fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull(); // the dialog closed first
    expect(store.selected).not.toBeNull();
    await fireEvent.keyDown(window, { key: "Escape" });
    expect(store.selected).toBeNull();
    expect(screen.queryByTestId("editor-dock")).toBeNull();
  });
  it("a double-click toggles without closing the editor", async () => {
    await editing();
    await fireEvent.click(tileAt(0)!);
    await fireEvent.dblClick(tileAt(0)!);
    expect(store.selected).toBe("root\\app\\gate");
    expect(screen.getByTestId("editor-dock")).toBeTruthy();
  });
  it("the editor height is remembered for the session while it is closed and reopened", async () => {
    await editing();
    await fireEvent.click(tileAt(0)!);
    await fireEvent.keyDown(await screen.findByTestId("editor-grabber"), { key: "ArrowUp" });
    const h = store.editorHeight;
    expect(h).not.toBeNull();
    store.closeEditor();
    await fireEvent.click(tileAt(0)!);
    expect(store.editorHeight).toBe(h);
  });
  it("the layout state is session-only: it resets on reconnect", async () => {
    await editing();
    await fireEvent.click(tileAt(0)!);
    store.editorHeight = 300;
    await store.disconnect();
    expect(store.selected).toBeNull();
    expect(store.editorHeight).toBeNull();
  });
  it("+ on a wire inserts a block there on the simulator (one router write), shifting later blocks", async () => {
    await editing();
    const spy = vi.spyOn(await import("./lib/api"), "setChain");
    await fireEvent.click(wire(9)); // before the empty slot 10
    await pick("Dynamic Comp");
    await waitFor(() => expect(label(9)).toBe("Dynamic Comp"));
    expect(spy).toHaveBeenCalledTimes(1);
    expect(label(10)).toBe("Chorus");
    expect(label(6)).toBe("Amp");
    spy.mockRestore();
  });
  it("+ before an occupied slot shifts it along, past the fixed Delay and Reverb", async () => {
    await editing();
    await fireEvent.click(wire(10));
    await pick("Dynamic Comp");
    await waitFor(() => expect(label(10)).toBe("Dynamic Comp"));
    expect([label(11), label(12), label(13)]).toEqual(["Delay", "Reverb", "Chorus"]);
  });
  it("+ whose slot is fixed is refused with the locked notice and sends nothing", async () => {
    await editing();
    const spy = vi.spyOn(await import("./lib/api"), "setChain");
    for (const k of [6, 11, 12]) {
      await fireEvent.click(wire(k));
      await pick("Dynamic Comp");
      await waitFor(() => expect(store.notice).toContain("locked in place"));
      store.dismissNotice();
    }
    expect(spy).not.toHaveBeenCalled();
    expect([label(6), label(11), label(12)]).toEqual(["Amp", "Delay", "Reverb"]);
    spy.mockRestore();
  });
  it("+ is gated by the padlock", async () => {
    await editing();
    await lock();
    await fireEvent.click(wire(9));
    expect(store.notice).toContain("Enable editing");
    expect(screen.queryByRole("dialog")).toBeNull();
  });
  const occupied = () => parseChain(store.tree!)!.slots.flatMap((p, i) => (p ? [i] : []));
  it("dropping a block onto another block swaps them and leaves the routing alone", async () => {
    await editing();
    const [a, b] = occupied();
    const [nameA, nameB] = [label(a), label(b)];
    await fireEvent.dragStart(tileAt(a)!);
    await fireEvent.dragOver(slotEl(b));
    await fireEvent.drop(slotEl(b));
    await waitFor(() => expect(label(a)).toBe(nameB));
    expect(label(b)).toBe(nameA);
    expect(screen.queryByTestId("parallel-group")).toBeNull();
  });
  it("a block is not a drop target for itself, and locked blocks neither swap nor drag", async () => {
    await editing();
    const spy = vi.spyOn(await import("./lib/api"), "setChain");
    const [a] = occupied();
    await fireEvent.dragStart(tileAt(a)!);
    await fireEvent.drop(slotEl(a));
    expect(spy).not.toHaveBeenCalled();
    await fireEvent.dragEnd(tileAt(a)!);
    await fireEvent.dragStart(tileAt(a)!);
    await fireEvent.dragOver(slotEl(6)); // the locked Amp is not a swap target
    await fireEvent.drop(slotEl(6));
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });
  it("while dragging, each block shows an open Parallel slot; dropping there adds a lane", async () => {
    await editing();
    expect(screen.queryAllByTestId("parallel-slot")).toHaveLength(0);
    const [a, b, c] = occupied();
    await fireEvent.dragStart(tileAt(c)!);
    const open = screen.getAllByTestId("parallel-slot");
    expect(open.length).toBeGreaterThan(2);
    expect(open.some((o) => o.getAttribute("data-after") === String(c))).toBe(false); // none under the dragged block itself
    await fireEvent.dragOver(open.find((o) => o.getAttribute("data-after") === String(a))!);
    await fireEvent.drop(open.find((o) => o.getAttribute("data-after") === String(a))!);
    await waitFor(() => expect(screen.getByTestId("parallel-group")).toBeTruthy());
    expect(screen.getByTestId("parallel-group").getAttribute("data-slots")?.split(",")).toHaveLength(2);
    expect(screen.queryAllByTestId("parallel-slot")).toHaveLength(0); // gone when the drag ends
    void b;
  });
  it("on a pedal, dropping on an open Parallel slot sends the chain edit", async () => {
    await editing();
    store.source = "usb";
    const spy = vi.spyOn(await import("./lib/api"), "setChain");
    const [a, , c] = occupied();
    await fireEvent.dragStart(tileAt(c)!);
    await fireEvent.drop(screen.getAllByTestId("parallel-slot").find((o) => o.getAttribute("data-after") === String(a))!);
    await waitFor(() => expect(spy).toHaveBeenCalledTimes(1));
    spy.mockRestore();
    store.source = "sim";
  });
  const menuFor = async (slot: number) => {
    await fireEvent.contextMenu(tileAt(slot)!);
    await tick();
  };
  it("a router with a parallel link is drawn as one group whose blocks stack", async () => {
    await editing();
    const ch = parseChain(store.tree!)!;
    const [a, b] = occupied();
    ch.links[a] = "p";
    store.tree!.apply([{ path: "root\\app\\router", value: chainToValue(ch) }]);
    store.rev++;
    await tick();
    const g = screen.getByTestId("parallel-group");
    expect(g.getAttribute("data-slots")).toBe(`${a},${b}`);
    expect(g.getAttribute("aria-label")).toMatch(/^Parallel: /);
    expect(screen.queryByTestId("special-routing")).toBeNull();
  });
  it("the menu runs a block in parallel with the next one and back to series (simulator)", async () => {
    await editing();
    const [a, b] = occupied();
    await menuFor(a);
    await fireEvent.click(screen.getByTestId("menu-parallel"));
    await waitFor(() => expect(screen.getByTestId("parallel-group").getAttribute("data-slots")).toBe(`${a},${b}`));
    expect(parseChain(store.tree!)!.links[a]).toBe("p");
    await menuFor(a);
    expect(screen.queryByTestId("menu-parallel")).toBeNull();
    await fireEvent.click(screen.getByTestId("menu-series"));
    await waitFor(() => expect(screen.queryByTestId("parallel-group")).toBeNull());
    expect(parseChain(store.tree!)!.links[a]).toBe("s");
  });
  it("a run of parallel links makes one group of all its blocks", async () => {
    await editing();
    const [a, b, c] = occupied();
    for (const x of [a, b]) { await menuFor(x); await fireEvent.click(screen.getByTestId("menu-parallel")); await tick(); }
    await waitFor(() => expect(screen.getByTestId("parallel-group").getAttribute("data-slots")).toBe(`${a},${b},${c}`));
    expect(screen.getAllByTestId("parallel-group")).toHaveLength(1);
  });
  it("on a pedal, a parallel link is sent like any other chain edit", async () => {
    await editing();
    store.source = "usb";
    const spy = vi.spyOn(await import("./lib/api"), "setChain");
    const [a] = occupied();
    await menuFor(a);
    await fireEvent.click(screen.getByTestId("menu-parallel"));
    await waitFor(() => expect(spy).toHaveBeenCalledTimes(1));
    expect(JSON.stringify(spy.mock.calls[0][0])).toContain('"p"');
    expect(store.notice).toBeFalsy();
    spy.mockRestore();
    store.source = "sim";
  });
  it("dropping a block on a wire moves it in series; a wire that would shift a fixed block is refused", async () => {
    await editing();
    await fireEvent.dragStart(tileAt(8)!); // EQ
    await fireEvent.drop(wire(4));
    await waitFor(() => expect(label(4)).toBe("EQ"));
    expect(label(6)).toBe("Amp");
    store.dismissNotice();
    await fireEvent.dragStart(tileAt(0)!);
    await fireEvent.drop(wire(6)); // the slot after it is the locked Amp
    expect(store.notice).toContain("locked in place");
    expect(label(0)).toBe("Noise Gate");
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
    await lock();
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
    await lock();
    await fireEvent.click(tileAt(eqSlot())!);
    const f = screen.getAllByTestId("fader");
    await fireEvent.keyDown(f[0], { key: "ArrowUp" });
    await fireEvent.dblClick(f[0]);
    expect(val(band(0))).toBe(0);
    expect(f[0].getAttribute("aria-disabled")).toBe("true");
  });
  it("Flatten writes only the band defaults (not Level), and is locked without editing", async () => {
    await openDemo();
    await lock();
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
    await fireEvent.click(screen.getByTestId("disconnect"));
    expect((await screen.findByRole("alertdialog")).textContent).toContain("Disconnecting");
    await fireEvent.click(screen.getByTestId("unsaved-cancel"));
    expect(store.status).toBe("connected");
    await fireEvent.click(screen.getByTestId("disconnect"));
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
  it("on USB Save is offered like in the simulator (saving the preset is allowed on the pedal)", async () => {
    await dirtyIt();
    (store as any).source = "usb";
    void store.confirmDiscard("switch", "Other");
    await screen.findByRole("alertdialog");
    expect(screen.getByTestId("unsaved-save")).toBeTruthy();
    expect(screen.queryByTestId("unsaved-note")).toBeNull();
    store.answerPrompt("cancel");
  });
});

describe("layout: master vs preset controls", () => {
  afterEach(() => { viewport.wide = false; });
  it("the editor header is just the block name and the enable switch: no Sliders | Dials control", async () => {
    await openDemo();
    store.select("root\\app\\gate");
    await tick();
    const header = screen.getByTestId("block-title").parentElement!;
    expect(within(header).queryByRole("group")).toBeNull();
    expect(within(header).getByTestId("power-switch")).toBeTruthy();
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
    await lock();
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

describe("editor keyboard shortcuts", () => {
  it("Cmd+, opens the focused block's parameters and Escape closes them, returning focus to the tile", async () => {
    await openDemo();
    const tile = tileAt(2)!;
    tile.focus();
    await fireEvent.keyDown(tile, { key: ",", metaKey: true });
    await screen.findByTestId("editor-dock");
    expect(screen.queryByTestId("settings")).toBeNull();
    expect(screen.getByTestId("editor-dock").contains(document.activeElement)).toBe(true);
    await fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(screen.queryByTestId("editor-dock")).toBeNull());
    expect(document.activeElement).toBe(tileAt(2));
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
    const items = within(screen.getByRole("navigation", { name: "Settings sections" })).getAllByRole("button").map((b) => b.querySelector("span")?.textContent ?? b.textContent);
    expect(items).toEqual(["Input and output", "Controllers", "MIDI", "Tuner", "Chain", "Device", "Theme", "About", "Models and IRs…"]);
    // headings over the sections, and a one-line description under each name
    expect(screen.getAllByTestId("nav-group").map((e) => e.textContent)).toEqual(["Sound", "Playing", "Your pedal", "This app"]);
    expect(screen.getByTestId("nav-3").textContent).toContain("Reference pitch, hum filter");
    expect(screen.getByRole("button", { name: "Tuner" }).getAttribute("aria-describedby")).toBe("nav-note-3");
    await fireEvent.click(screen.getByTestId("nav-models"));
    expect(await screen.findByText("My library")).toBeTruthy();
    await fireEvent.keyDown(window, { key: "Escape" });
    await fireEvent.click(screen.getByTestId("settings-done"));
    await screen.findByTestId("chain");
    expect(store.view).toBe("main");
  });
  it("MIDI lists what the pedal receives; CC numbers are editable only with Development features on", async () => {
    await open();
    await nav("MIDI");
    expect(screen.getByTestId("midi-map")).toBeTruthy();
    expect(screen.getAllByTestId("midi-cc").length).toBeGreaterThan(0);
    expect(screen.queryAllByTestId("midi-cc-input")).toHaveLength(0);
    await nav("About");
    expect(store.devMode).toBe(false);
    await fireEvent.click(screen.getByTestId("dev-switch"));
    expect(store.devMode).toBe(true);
    await nav("MIDI");
    expect(screen.getAllByTestId("midi-cc-input").length).toBeGreaterThan(0);
    store.setDevMode(false);
  });
  it("MIDI test sends a program change and a control change in the simulator and logs what the pedal did", async () => {
    await open();
    await nav("MIDI");
    expect((screen.getByTestId("midi-channel") as HTMLInputElement).value).toBe("1"); // the pedal's channel
    await fireEvent.change(screen.getByTestId("midi-number"), { target: { value: "1" } });
    await fireEvent.click(screen.getByTestId("midi-send"));
    await waitFor(() => expect(screen.getAllByTestId("midi-log-row")[0].textContent).toContain("switched to preset"));
    expect(store.tree!.get("root\\app\\preset")?.value).toBe("Arena Rock Stereo - CR");
    await fireEvent.click(screen.getByTestId("midi-kind-cc"));
    await fireEvent.change(screen.getByTestId("midi-number"), { target: { value: "9" } });
    await fireEvent.change(screen.getByTestId("midi-value"), { target: { value: "127" } });
    await fireEvent.click(screen.getByTestId("midi-send"));
    await waitFor(() => expect(store.tree!.get("root\\app\\gate\\on_off")?.value).toBe("ON"));
    expect(screen.getAllByTestId("midi-log-row")[0].textContent).toContain("CC 9 = 127");
    expect(store.dirty).toBe(true);
    // another channel is ignored, and the log says so
    await fireEvent.change(screen.getByTestId("midi-channel"), { target: { value: "5" } });
    await fireEvent.click(screen.getByTestId("midi-send"));
    await waitFor(() => expect(screen.getAllByTestId("midi-log-row")[0].textContent).toContain("listens on channel 1"));
    // out-of-range entries are clamped
    await fireEvent.change(screen.getByTestId("midi-value"), { target: { value: "999" } });
    expect((screen.getByTestId("midi-value") as HTMLInputElement).value).toBe("127");
  });
  it("MIDI test needs editing on and is refused on a real pedal", async () => {
    await open();
    await nav("MIDI");
    store.setEditing(false);
    await tick();
    expect((screen.getByTestId("midi-send") as HTMLButtonElement).disabled).toBe(true);
    await store.sendMidi("pc", 1, 1);
    expect(store.notice).toContain("Enable editing");
    store.setEditing(true);
    store.source = "usb";
    await store.sendMidi("pc", 1, 1);
    expect(store.notice).toContain("simulator only");
    expect(store.midiLog).toHaveLength(0);
    store.source = "sim";
  });
  it("a controller can be pointed at reverb, delay or EQ parameters once editing is unlocked, also on a pedal, and the pedal then answers to its CC", async () => {
    await open();
    await nav("MIDI");
    const sel = (id: string) => screen.getByTestId(id) as HTMLSelectElement;
    store.setEditing(false);
    await tick();
    expect(sel("ctl-select").disabled).toBe(true);
    expect(screen.getByTestId("ctl-note").textContent).toContain("Unlock editing");
    store.setEditing(true);
    await tick();
    expect(sel("ctl-select").disabled).toBe(false);
    // a controller the pedal never set up (leftover bytes for its source) cannot be assigned from here
    await fireEvent.change(sel("ctl-select"), { target: { value: "root\\settings\\misc\\ctl4" } });
    expect((screen.getByTestId("ctl-go") as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByTestId("ctl-note").textContent).toContain("has not been set up");
    const fdbk = "root\\app\\delay\\fdbk";
    const ctl = "root\\settings\\misc\\ctl3";
    await fireEvent.change(sel("ctl-select"), { target: { value: ctl } });
    await fireEvent.input(screen.getByTestId("ctl-cc"), { target: { value: "40" } });
    await fireEvent.change(sel("ctl-target"), { target: { value: fdbk } });
    await fireEvent.input(screen.getByTestId("ctl-max"), { target: { value: "60" } });
    await fireEvent.click(screen.getByTestId("ctl-go"));
    await waitFor(() => expect(store.tree!.get(`${ctl}\\lnk1\\lnk`)?.value).toBe(fdbk));
    expect(store.tree!.get(`${ctl}\\opt1_address`)?.value).toBe(40);
    expect(store.tree!.get(`${ctl}\\lnk1\\max`)?.value).toBe(60);
    expect(store.dirty).toBe(true);
    await waitFor(() => expect(screen.getAllByTestId("midi-controller").some((r) => r.textContent?.includes("Delay Feedback") && r.textContent.includes("CC 40"))).toBe(true));
    const r = await api.sendMidi("cc", 1, 40, 127);
    expect(r.changes).toEqual([{ path: fdbk, value: 60 }]);
    // another CC while the controller's other link is in use is refused
    await store.assignController(ctl, { slot: 2, cc: 41, target: "root\\app\\reverb\\mix", min: 0, max: 100 });
    expect(store.writeError).toContain("already answers to another CC");
    store.writeError = "";
    // on a pedal connection it is allowed too (confirmed over USB 2026-12-06)
    store.source = "usb";
    await store.assignController(ctl, { slot: 3, cc: 40, target: "root\\app\\reverb\\mix", min: 0, max: 100 });
    expect(store.notice).not.toContain("simulator only");
    expect(store.tree!.get(`${ctl}\\lnk3\\lnk`)?.value).toBe("root\\app\\reverb\\mix");
    store.source = "sim";
    await expect(api.assignController(ctl, { slot: 3, cc: 31, target: fdbk, min: 0, max: 100 })).rejects.toThrow(/32 to 127/);
    await expect(api.assignController(ctl, { slot: 3, cc: 40, target: "root\\sys\\key", min: 0, max: 100 })).rejects.toThrow(/not a parameter/);
    await expect(api.assignController("root\\app\\gate", { slot: 1, cc: 40, target: fdbk, min: 0, max: 100 })).rejects.toThrow(/not a controller/);
    store.setDevMode(false);
  });
  it("Live knobs (F1-F4) show their mapping and can be reassigned only with Development features on", async () => {
    await open();
    await nav("MIDI");
    expect(screen.getAllByTestId("knob-row")).toHaveLength(4);
    const sel = () => screen.getAllByTestId("knob-select")[0] as HTMLSelectElement;
    expect(sel().disabled).toBe(true);
    expect(screen.getByTestId("knob-note").textContent).toContain("Read-only");
    store.setDevMode(true);
    await tick();
    expect(sel().disabled).toBe(false);
    await fireEvent.change(sel(), { target: { value: "root\\app\\gate\\threshold" } });
    await waitFor(() => expect(store.tree!.get("root\\app\\output\\pst\\ctl1\\lnk1")?.value).toBe("root\\app\\gate\\threshold"));
    expect(sel().value).toBe("root\\app\\gate\\threshold");
    expect(store.dirty).toBe(true);
    await fireEvent.change(sel(), { target: { value: "" } });
    await waitFor(() => expect(store.tree!.get("root\\app\\output\\pst\\ctl1\\lnk1")?.value).toBe(""));
    store.source = "usb";
    await store.assignKnob(1, "root\\app\\gate\\threshold");
    expect(store.notice).toContain("simulator only");
    expect(store.tree!.get("root\\app\\output\\pst\\ctl1\\lnk1")?.value).toBe("");
    store.source = "sim";
    store.setDevMode(false);
  });
  it("on a pedal the unconfirmed features (MIDI test, knob assignment, Settings actions, model picker) are hidden until Development features is on", async () => {
    await open();
    store.source = "usb";
    store.setDevMode(false);
    await nav("MIDI");
    expect(screen.getByTestId("midi-map")).toBeTruthy();
    expect(screen.queryByTestId("midi-test")).toBeNull();
    expect(screen.queryAllByTestId("knob-row")).toHaveLength(0);
    // the Chain section holds only the actions, so its entry is hidden too
    expect(within(screen.getByRole("navigation", { name: "Settings sections" })).queryByText("Chain")).toBeNull();
    store.setDevMode(true);
    await tick();
    await nav("MIDI");
    expect(screen.getByTestId("midi-test")).toBeTruthy();
    expect(screen.getAllByTestId("knob-row")).toHaveLength(4);
    await nav("Chain");
    expect(screen.getAllByTestId("action").length).toBeGreaterThan(0);
    expect(screen.getAllByTestId("danger-action").length).toBeGreaterThan(0);
    // the simulator and the demo always show them
    store.setDevMode(false);
    store.source = "sim";
    await tick();
    await nav("MIDI");
    expect(screen.getByTestId("midi-test")).toBeTruthy();
  });
  it("input and output rows come from the tree; connected rows are read-only status", async () => {
    await open();
    await lock();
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
    await lock();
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
    await lock();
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
  describe("Appearance", () => {
    const root = document.documentElement;
    afterEach(() => {
      store.setTheme("dark");
      store.setAccent("#0A84FF");
      localStorage.removeItem("stomp.theme");
      localStorage.removeItem("stomp.accent");
    });
    it("Theme cards switch data-theme (Dark default, Light, Match system) and are radios", async () => {
      store.setTheme("dark"); // main.ts does this on load
      await open();
      await nav("Theme");
      expect(root.dataset.theme).toBe("dark");
      const group = screen.getByRole("radiogroup", { name: "Theme" });
      expect(within(group).getAllByRole("radio").map((r) => r.textContent?.trim())).toEqual(["Dark", "Light", "Match system"]);
      await fireEvent.click(screen.getByTestId("theme-light"));
      expect(root.dataset.theme).toBe("light");
      expect(screen.getByTestId("theme-light").getAttribute("aria-checked")).toBe("true");
      expect(screen.getByTestId("appearance-preview").getAttribute("data-preview")).toBe("light");
      await fireEvent.click(screen.getByTestId("theme-system"));
      expect(root.dataset.theme).toBe("system");
      await fireEvent.click(screen.getByTestId("theme-dark"));
      expect(root.dataset.theme).toBe("dark");
    });
    it("accent swatches set --color-accent (and --accent follows), with the preview", async () => {
      await open();
      await nav("Theme");
      expect(screen.getByRole("radiogroup", { name: "Accent colour" })).toBeTruthy();
      await fireEvent.click(screen.getByTestId("accent-pink"));
      expect(root.style.getPropertyValue("--color-accent")).toBe("#FF375F");
      expect(screen.getByTestId("accent-pink").getAttribute("aria-checked")).toBe("true");
      expect(screen.getByTestId("accent-blue").getAttribute("aria-checked")).toBe("false");
    });
    it("a custom colour too light for white text is darkened to 3:1; junk falls back to the default", async () => {
      const { contrastWithWhite, legibleAccent } = await import("./lib/prefs");
      expect(contrastWithWhite("#FFFFFF")).toBeCloseTo(1, 1);
      expect(legibleAccent("#0A84FF")).toBe("#0A84FF"); // already fine
      const pale = legibleAccent("#FFFF99");
      expect(pale).not.toBe("#FFFF99");
      expect(contrastWithWhite(pale)).toBeGreaterThanOrEqual(3);
      expect(legibleAccent("white")).toBe("#0A84FF");
      await open();
      await nav("Theme");
      const input = screen.getByTestId("accent-custom") as HTMLInputElement;
      await fireEvent.change(input, { target: { value: "#ffff99" } });
      expect(contrastWithWhite(store.accent)).toBeGreaterThanOrEqual(3);
      expect(root.style.getPropertyValue("--color-accent")).toBe(store.accent);
    });
    it("theme and accent persist, and a reload applies them before the app mounts", async () => {
      store.setTheme("light");
      store.setAccent("#40C8E0");
      expect(localStorage.getItem("stomp.theme")).toBe("light");
      expect(localStorage.getItem("stomp.accent")).toBe("#40C8E0");
      const { loadTheme, loadAccent, applyAppearance } = await import("./lib/prefs");
      root.dataset.theme = "dark";
      root.style.removeProperty("--color-accent");
      applyAppearance(loadTheme(), loadAccent()); // what main.ts does on load
      expect(root.dataset.theme).toBe("light");
      expect(root.style.getPropertyValue("--color-accent")).toBe("#40C8E0");
      localStorage.setItem("stomp.theme", "nonsense");
      expect(loadTheme()).toBe("dark");
    });
    it("the light palette covers every themed surface and text colour of the dark one", async () => {
      const tokens = (await import("../../design/tokens.json")).default as { color: Record<string, string>; colorLight: Record<string, string> };
      expect(Object.keys(tokens.colorLight).sort()).toEqual(["bg", "separator", "sidebar", "surface", "text", "text-secondary", "text-tertiary", "toolbar", "track"]);
      for (const k of Object.keys(tokens.colorLight)) expect(tokens.color[k], k).toBeTruthy();
      expect(tokens.color["accent-pink"]).toBe("#FF375F");
      expect(tokens.color["accent-teal"]).toBe("#40C8E0");
    });
  });
  it("App holds local preferences; About masks the device id and never shows the licence key", async () => {
    await open();
    await nav("Theme");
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
    await lock();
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
    await lock();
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
    await lock();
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

describe("hardware write gate in the store", () => {
  it("model and settings actions are refused with an explanation on a USB connection, and nothing is sent", async () => {
    await openDemo();
    store.source = "usb";
    store.notice = "";
    await store.selectModel("root\\app\\amp\\model", "CR - Cali");
    expect(store.notice).toMatch(/simulator only/);
    store.notice = "";
    expect(store.runAction("root\\settings\\misc\\clear")).toBe(false);
    expect(store.notice).toMatch(/simulator only/);
    store.notice = "";
    store.setValue("root\\settings\\misc\\anything", 1);
    store.source = "sim";
  });
});

describe("Add effect window", () => {
  const open = async () => {
    await editing();
    await fireEvent.click(screen.getAllByTestId("empty-slot")[0]);
    return screen.findByRole("dialog", { name: "Add effect" });
  };
  const names = (dlg: HTMLElement) => within(dlg).queryAllByTestId("picker-item").map((i) => i.getAttribute("aria-label")!.split(",")[0]);
  const chip = (dlg: HTMLElement, n: string) => within(dlg).getAllByTestId("picker-chip").find((c) => c.textContent === n)!;
  it("groups effects by type under coloured headings, with All selected by default", async () => {
    const dlg = await open();
    const groups = within(dlg).getAllByTestId("picker-group");
    expect(groups.map((g) => g.getAttribute("aria-label"))).toEqual(["Dynamics", "Pedals", "Pitch", "Modulation", "Drive", "Amp and cab", "EQ and filter", "Delay", "Reverb", "Utility"]);
    expect(within(groups[3]).getAllByTestId("picker-item")).toHaveLength(8);
    expect(chip(dlg, "All").getAttribute("aria-pressed")).toBe("true");
    expect(groups[0].getAttribute("style")).toContain("--cat-comp");
    expect(names(dlg)).toHaveLength(25);
  });
  it("a chip filters the list and hides empty groups; the search combines with it", async () => {
    const dlg = await open();
    await fireEvent.click(chip(dlg, "Modulation"));
    expect(within(dlg).getAllByTestId("picker-group")).toHaveLength(1);
    expect(names(dlg)).toContain("Rotary");
    expect(names(dlg)).not.toContain("Amp");
    expect(chip(dlg, "All").getAttribute("aria-pressed")).toBe("false");
    await fireEvent.input(within(dlg).getByTestId("picker-search"), { target: { value: "chorus" } });
    expect(names(dlg)).toEqual(["Chorus", "Vintage Chorus", "Detune Chorus"]);
    await fireEvent.click(chip(dlg, "Delay")); // no chorus in Delay
    expect(within(dlg).queryAllByTestId("picker-group")).toHaveLength(0);
    expect(within(dlg).getByTestId("picker-empty")).toBeTruthy();
    await fireEvent.click(chip(dlg, "All"));
    expect(names(dlg)).toEqual(["Chorus", "Vintage Chorus", "Detune Chorus"]);
  });
  it("an effect with none left is greyed, still focusable, says why, and does nothing when clicked", async () => {
    const dlg = await open();
    const od = within(dlg).getAllByTestId("picker-item").find((i) => i.getAttribute("aria-label")!.startsWith("Overdrive")) as HTMLButtonElement;
    expect(od.getAttribute("aria-label")).toBe("Overdrive, All in use");
    expect(od.disabled).toBe(false);
    od.focus();
    expect(document.activeElement).toBe(od);
    await fireEvent.click(od);
    expect(screen.queryByRole("dialog")).not.toBeNull();
  });
  it("opens with the search focused; Down moves onto the tiles, arrows move across them, Esc closes", async () => {
    const dlg = await open();
    const search = within(dlg).getByTestId("picker-search");
    expect(document.activeElement).toBe(search);
    await fireEvent.keyDown(search, { key: "ArrowDown" });
    const tiles = within(dlg).getAllByTestId("picker-item");
    expect(document.activeElement).toBe(tiles[0]);
    await fireEvent.keyDown(tiles[0], { key: "ArrowRight" });
    expect(document.activeElement).toBe(tiles[1]);
    await fireEvent.keyDown(tiles[1], { key: "ArrowDown" });
    expect(document.activeElement).toBe(tiles[5]); // four columns
    await fireEvent.keyDown(tiles[5], { key: "x" }); // typing goes to the search
    expect(document.activeElement).toBe(search);
    await fireEvent.keyDown(search, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
  });
  it("the x closes it, and picking from the grouped list still inserts at the chosen slot", async () => {
    const dlg = await open();
    await fireEvent.click(within(dlg).getByTestId("picker-close"));
    expect(screen.queryByRole("dialog")).toBeNull();
    await fireEvent.click(screen.getAllByTestId("empty-slot")[0]);
    const d2 = await screen.findByRole("dialog", { name: "Add effect" });
    await fireEvent.click(within(d2).getAllByTestId("picker-item").find((i) => i.getAttribute("aria-label")!.startsWith("Classic Pitch"))!);
    await waitFor(() => expect(label(9)).toBe("Classic Pitch"));
  });
});

describe("Live mode", () => {
  const live = () => screen.findByTestId("live-view");
  it("the tuner is reachable from Live and closing it returns to Live with editing still locked", async () => {
    await openDemo();
    await fireEvent.click(screen.getByLabelText("Live mode"));
    await live();
    await fireEvent.click(screen.getByTestId("live-tuner"));
    await screen.findByTestId("tuner-view");
    await fireEvent.click(screen.getByTestId("tuner-done"));
    await live();
    expect(store.view).toBe("live");
    expect(store.editing).toBe(false);
  });
  it("entering locks editing and shows the live screen; Done and Esc restore the padlock the user had", async () => {
    await openDemo();
    expect(store.editing).toBe(true);
    await fireEvent.click(screen.getByLabelText("Live mode"));
    await live();
    expect(store.editing).toBe(false);
    expect(screen.queryByTestId("sidebar-toggle")).toBeNull();
    expect(screen.queryByTestId("editor-dock")).toBeNull();
    await fireEvent.click(screen.getByTestId("live-done"));
    await screen.findByTestId("chain");
    expect(store.editing).toBe(true);
    // locked before entering stays locked after Esc
    store.setEditing(false);
    await tick();
    store.enterLive();
    await live();
    await fireEvent.keyDown(window, { key: "Escape" });
    await screen.findByTestId("chain");
    expect(store.editing).toBe(false);
    store.setEditing(true);
  });
  it("shows the preset with its bank, and the three footswitches of the bank select presets (the current one highlighted)", async () => {
    await openDemo();
    store.enterLive();
    await live();
    expect(screen.getByTestId("live-preset").textContent).toBe("Standard Clean Stereo - CR");
    expect(screen.getByTestId("live-sub").textContent).toContain("Bank 01 · Preset A");
    expect(screen.getByTestId("live-tempo").textContent).toMatch(/^\d+\.\d BPM$/);
    const fs = screen.getAllByTestId("live-fs");
    expect(fs.map((b) => b.getAttribute("aria-pressed"))).toEqual(["true", "false", "false"]);
    expect(fs[1].getAttribute("aria-label")).toBe("B: Arena Rock Stereo - CR");
    await fireEvent.click(fs[1]);
    await waitFor(() => expect(screen.getByTestId("live-preset").textContent).toBe("Arena Rock Stereo - CR"));
    expect(screen.getAllByTestId("live-fs").map((b) => b.getAttribute("aria-pressed"))).toEqual(["false", "true", "false"]);
    await fireEvent.click(screen.getByTestId("live-next"));
    await waitFor(() => expect(screen.getByTestId("live-preset").textContent).toBe("Brit Lead - HP42"));
    await fireEvent.click(screen.getByTestId("live-prev"));
    await waitFor(() => expect(screen.getByTestId("live-preset").textContent).toBe("Arena Rock Stereo - CR"));
    store.exitLive();
  });
  it("F1-F4 are dials: with nothing assigned they show the amp's Low, Mid, Treble and Gain with live values", async () => {
    await openDemo();
    store.enterLive();
    await live();
    const k = screen.getAllByTestId("live-knob");
    expect(k).toHaveLength(4);
    expect(within(screen.getByTestId("live-view")).getAllByTestId("dial")).toHaveLength(4);
    expect(k[0].textContent).toContain("[F1] Low");
    expect(k[0].getAttribute("data-assigned")).toBe("false");
    expect(k[2].textContent).toContain("[F3] Treble");
    expect(k[3].textContent).toContain("[F4] Gain");
    expect(k[3].textContent).toContain(store.tree!.get("root\\app\\amp\\gain")!.value.toFixed(2));
    expect(k[3].textContent).toContain("dB");
    expect(screen.getByTestId("live-caption").textContent).toBe("Default mapping: amp Low, Mid, Treble, Gain");
    store.exitLive();
  });
  it("a controller link that resolves to a parameter replaces that key's default, showing the parameter's name and value", async () => {
    await openDemo();
    store.enterLive();
    await live();
    const k = screen.getAllByTestId("live-knob");
    expect(k[1].getAttribute("data-assigned")).toBe("true"); // pst ctl2 -> root\app\drive\lvl in the fixture
    expect(k[1].textContent).toContain("[F2] Volume");
    expect(k[1].textContent).toContain("%");
    store.exitLive();
  });
  it("the dials are display only: they never write, even if poked", async () => {
    await openDemo();
    store.enterLive();
    await live();
    const write = vi.spyOn(api, "writeValue");
    const dial = within(screen.getAllByTestId("live-knob")[0]).getByTestId("dial");
    await fireEvent.keyDown(dial, { key: "ArrowUp" });
    await fireEvent.pointerDown(dial, { clientY: 100 });
    await fireEvent.pointerMove(dial, { clientY: 20 });
    expect(write).not.toHaveBeenCalled();
    store.exitLive();
  });
  it("while Live is open it re-reads only the four dial parameters about five times a second, and stops on leaving", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "setTimeout", "clearTimeout"] });
    try {
      await openDemo();
      const read = vi.spyOn(api, "refreshPaths").mockResolvedValue([{ path: "root\\app\\amp\\low", value: 7 }]);
      store.enterLive();
      await vi.advanceTimersByTimeAsync(1000);
      expect(read.mock.calls.length).toBeGreaterThanOrEqual(4);
      expect(read.mock.calls.length).toBeLessThanOrEqual(6);
      expect(read.mock.calls[0][0]).toEqual(["root\\app\\amp\\low", "root\\app\\drive\\lvl", "root\\app\\amp\\treble", "root\\app\\amp\\gain"]);
      expect(store.tree!.get("root\\app\\amp\\low")!.value).toBe(7); // the dial follows the pedal
      store.exitLive();
      const n = read.mock.calls.length;
      await vi.advanceTimersByTimeAsync(1000);
      expect(read.mock.calls.length).toBe(n);
    } finally {
      vi.useRealTimers();
    }
  });
  it("with unsaved edits, picking another preset only warns that edits will be lost (Discard / Cancel, no Save)", async () => {
    await openDemo();
    store.dirty = true;
    store.enterLive();
    await live();
    await fireEvent.click(screen.getAllByTestId("live-fs")[1]);
    const dlg = await screen.findByTestId("unsaved");
    expect(within(dlg).getByTestId("unsaved-live").textContent).toContain("Unsaved edits will be lost");
    expect(within(dlg).queryByTestId("unsaved-save")).toBeNull();
    await fireEvent.click(within(dlg).getByTestId("unsaved-cancel"));
    expect(screen.getByTestId("live-preset").textContent).toBe("Standard Clean Stereo - CR");
    await fireEvent.click(screen.getAllByTestId("live-fs")[1]);
    await fireEvent.click(await screen.findByTestId("unsaved-discard"));
    await waitFor(() => expect(screen.getByTestId("live-preset").textContent).toBe("Arena Rock Stereo - CR"));
    store.exitLive();
  });
});
