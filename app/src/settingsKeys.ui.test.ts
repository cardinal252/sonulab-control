// @vitest-environment jsdom
import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/svelte";
import { tick } from "svelte";
import App from "./App.svelte";
import { store } from "./lib/store.svelte";
import fx from "../public/tree.json";

beforeEach(async () => {
  localStorage.clear();
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(fx))));
  await store.connect("sim");
});
afterEach(async () => {
  cleanup();
  await store.disconnect();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function openSettings() {
  render(App);
  await fireEvent.click(await screen.findByTestId("open-settings"));
  await screen.findByTestId("settings");
  await tick();
}

describe("Settings keyboard and icons", () => {
  it("every section button has an icon", async () => {
    await openSettings();
    for (const b of document.querySelectorAll('nav button')) {
      expect(b.querySelector("svg.ic")).not.toBeNull();
      expect(b.querySelector("svg.ic")!.firstElementChild!.namespaceURI).toBe("http://www.w3.org/2000/svg"); // drawn as SVG, not unknown HTML elements
    }
  });
  it("Up/Down move through the sections and focus follows", async () => {
    await openSettings();
    store.settingsSection = 0;
    await fireEvent.keyDown(window, { key: "ArrowDown" });
    await tick();
    expect(store.settingsSection).toBe(1);
    expect(document.activeElement).toBe(screen.getByTestId("nav-1"));
    await fireEvent.keyDown(window, { key: "ArrowUp" });
    await fireEvent.keyDown(window, { key: "ArrowUp" });
    expect(store.settingsSection).toBe(0);
  });
  it("Cmd+, moves focus into the section; Esc goes back to the list, then closes", async () => {
    await openSettings();
    store.settingsSection = 0;
    await tick();
    await fireEvent.keyDown(window, { key: ",", metaKey: true });
    await tick(); await tick();
    expect(document.activeElement?.closest("main")).not.toBeNull();
    await fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    await tick(); await tick();
    expect(document.activeElement?.closest("nav")).not.toBeNull();
    expect(store.view).toBe("settings");
    await fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(store.view).toBe("main");
  });
});
