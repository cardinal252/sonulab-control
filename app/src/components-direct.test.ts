// Direct renders of leaf components with hand-made nodes, for the branches the demo pedal never produces.
import { tick } from "svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/svelte";
import fx from "../public/tree.json";
import App from "./App.svelte";
import Param from "./components/Param.svelte";
import EnumControl from "./components/EnumControl.svelte";
import BlockPanel from "./components/BlockPanel.svelte";
import { store } from "./lib/store.svelte";

const node = (type: string, meta: Record<string, unknown> = {}, value: unknown = null) =>
  ({ path: `root\\app\\fake\\${type}`, name: type, desc: `Fake ${type}`, type, value, meta, children: [] }) as never;

beforeEach(() => { vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(fx)))); });
afterEach(async () => { cleanup(); await store.disconnect(); vi.unstubAllGlobals(); vi.restoreAllMocks(); localStorage.clear(); });

async function connected() {
  render(App);
  await fireEvent.click(screen.getByTestId("connect-demo"));
  await screen.findByTestId("chain");
  cleanup();
}

describe("Param and EnumControl fallbacks", () => {
  it("renders actions, plain values, empty values and long enums", async () => {
    await connected();
    render(Param, { node: node("action", {}, "idle") });
    expect(screen.getByText("Run")).toBeTruthy();
    cleanup();
    render(Param, { node: node("action", {}, "busy") });
    expect(screen.getByText("busy")).toBeTruthy();
    cleanup();
    render(Param, { node: node("string", {}, "hello") });
    expect(screen.getByText("hello")).toBeTruthy();
    cleanup();
    render(Param, { node: node("string", {}, "") });
    expect(screen.getByText("–")).toBeTruthy();
    cleanup();
    store.controlStyle = "sliders";
    render(Param, { node: node("float", { min: 0, max: 1 }, 0.5) });
    expect(screen.getByTestId("slider")).toBeTruthy();
    cleanup();
    store.controlStyle = "dials";
    render(Param, { node: node("float", { min: 0, max: 1 }, 0.5) });
    expect(screen.getByTestId("dial")).toBeTruthy();
  });
  it("EnumControl: a select for long lists, plain text without options", async () => {
    await connected();
    render(EnumControl, { node: node("enum", { options: ["A", "B", "C", "D"] }, "A") });
    const sel = screen.getByRole("combobox") as HTMLSelectElement;
    await fireEvent.change(sel, { target: { value: "B" } });
    cleanup();
    render(EnumControl, { node: node("enum", {}, null) });
    expect(screen.getByText("–")).toBeTruthy();
    cleanup();
    render(EnumControl, { node: node("enum", {}, "X") });
    expect(screen.getByText("X")).toBeTruthy();
  });
});

describe("BlockPanel", () => {
  it("asks for a block when none is selected", async () => {
    await connected();
    store.select(null as never);
    render(BlockPanel);
    expect(screen.getByText("Select a block in the signal chain.")).toBeTruthy();
  });
});

describe("Settings extras", () => {
  it("follows the OS colour scheme live and handles the reset confirmation", async () => {
    let handler: (() => void) | undefined;
    const mq = { matches: false, addEventListener: (_: string, f: () => void) => (handler = f), removeEventListener: vi.fn() };
    vi.stubGlobal("matchMedia", vi.fn(() => mq));
    render(App);
    await fireEvent.click(screen.getByTestId("connect-demo"));
    await screen.findByTestId("chain");
    await fireEvent.click(screen.getByTestId("open-settings"));
    await screen.findByTestId("settings");
    mq.matches = true;
    handler?.();
    await tick();
    for (const label of ["Device", "Chain", "Controllers"]) {
      const b = screen.getAllByRole("button").find((x) => x.textContent === label);
      if (b) await fireEvent.click(b);
      for (const kind of ["action", "danger-action"]) {
        for (const a of screen.queryAllByTestId(kind)) {
          await fireEvent.click(a);
          await fireEvent.keyDown(window, { key: "Escape" });
          await fireEvent.click(a);
          const typed = screen.queryByTestId("reset-input") as HTMLInputElement | null;
          if (typed) {
            await fireEvent.input(typed, { target: { value: "nope" } });
            await fireEvent.keyDown(window, { key: "Enter" });
          }
          await fireEvent.keyDown(window, { key: "Escape" });
        }
      }
    }
    cleanup(); // runs the onMount cleanup
    expect(mq.removeEventListener).toHaveBeenCalled();
  });
  it("MIDI map: developer mode makes CC numbers editable", async () => {
    render(App);
    await fireEvent.click(screen.getByTestId("connect-demo"));
    await screen.findByTestId("chain");
    store.setDevMode(true);
    await fireEvent.click(screen.getByTestId("open-settings"));
    await screen.findByTestId("settings");
    await fireEvent.click(screen.getAllByRole("button").find((b) => b.textContent === "MIDI")!);
    const inputs = await screen.findAllByTestId("midi-cc-input");
    await fireEvent.change(inputs[0], { target: { value: "12" } });
    store.setDevMode(false);
  });
});

describe("Live knobs", () => {
  it("shows n/a for a knob whose parameter does not exist", async () => {
    render(App);
    await fireEvent.click(screen.getByTestId("connect-demo"));
    await screen.findByTestId("chain");
    store.tree!.nodes.delete("root\\app\\amp\\gain");
    store.rev++;
    await fireEvent.click(screen.getByTestId("live"));
    await screen.findByTestId("live-view");
    await waitFor(() => expect(document.body.textContent).toContain("n/a"));
  });
});

describe("ModelRow", () => {
  it("says so when no model matches the search", async () => {
    render(App);
    await fireEvent.click(screen.getByTestId("connect-demo"));
    await screen.findByTestId("chain");
    store.select("root\\app\\amp");
    await tick();
    await fireEvent.click(screen.getAllByTestId("model-row")[0].querySelector("button") ?? screen.getAllByTestId("model-row")[0]);
    const search = await screen.findByPlaceholderText("Search models");
    await fireEvent.input(search, { target: { value: "zzzz-none" } });
    expect(screen.getByText("No matching models")).toBeTruthy();
  });
  it("is a read-only row on a pedal until Development features is on", async () => {
    render(App);
    await fireEvent.click(screen.getByTestId("connect-demo"));
    await screen.findByTestId("chain");
    store.select("root\\app\\amp");
    await tick();
    store.source = "usb";
    store.setDevMode(false);
    await tick();
    const row = screen.getAllByTestId("model-row")[0] as HTMLButtonElement;
    expect(row.disabled).toBe(true);
    expect(row.getAttribute("title")).toContain("not confirmed");
    await fireEvent.click(row);
    expect(screen.queryByPlaceholderText("Search models")).toBeNull();
    store.setDevMode(true);
    await tick();
    expect((screen.getAllByTestId("model-row")[0] as HTMLButtonElement).disabled).toBe(false);
    store.setDevMode(false);
    store.source = "sim";
  });
});
