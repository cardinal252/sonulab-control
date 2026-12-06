// Live > Notes view: the song's note, full size, with a remembered text size.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/svelte";
import fx from "../public/tree.json";
import App from "./App.svelte";
import { store } from "./lib/store.svelte";
import { currentPreset, presetList } from "./lib/model";

describe("Live notes view", () => {
  beforeEach(() => { vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(fx)))); });
  afterEach(async () => { cleanup(); await store.disconnect(); vi.unstubAllGlobals(); localStorage.clear(); });

  it("shows a long multi-line note and changes its size", async () => {
    render(App);
    await fireEvent.click(screen.getByTestId("connect-demo"));
    await screen.findByTestId("chain");
    const cur = currentPreset(store.tree!);
    const id = store.createSetlist("Gig");
    const lyrics = Array.from({ length: 80 }, (_, i) => `Line ${i + 1}`).join("\n");
    store.addToSetlist(id, cur);
    store.setSetlistNote(id, 0, lyrics);
    expect(presetList(store.tree!).length).toBeGreaterThan(0);
    store.enterLive();
    await fireEvent.click(await screen.findByTestId("live-notes-toggle"));
    const text = await screen.findByTestId("live-notes-text");
    expect(text.textContent).toBe(lyrics);
    const before = text.style.fontSize;
    await fireEvent.click(screen.getByTestId("live-notes-larger"));
    await waitFor(() => expect(text.style.fontSize).not.toBe(before));
    expect(localStorage.getItem("stomp.liveNotesSize")).not.toBeNull();
    await fireEvent.keyDown(window, { key: "Escape" });
    await screen.findByTestId("live-preset");
  });
});
