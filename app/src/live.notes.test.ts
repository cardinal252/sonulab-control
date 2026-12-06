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

  it("steps songs, shows an empty note and a missing song, shrinks the text and goes back to the controls", async () => {
    render(App);
    await fireEvent.click(screen.getByTestId("connect-demo"));
    await screen.findByTestId("chain");
    const names = presetList(store.tree!).map((p) => p.name);
    const cur = currentPreset(store.tree!);
    const other = names.find((n) => n !== cur)!;
    const id = store.createSetlist("Gig");
    store.addToSetlist(id, cur, "First");
    store.addToSetlist(id, other);
    store.setSetlistNote(id, 1, "Capo 2");
    store.enterLive();
    await fireEvent.click(await screen.findByTestId("live-notes-toggle"));
    expect((await screen.findByTestId("live-notes-text")).textContent).toBe("No notes for this song.");
    await fireEvent.click(screen.getByTestId("live-notes-next"));
    await waitFor(() => expect(screen.getByTestId("live-notes-text").textContent).toBe("Capo 2"));
    await fireEvent.click(screen.getByTestId("live-notes-prev"));
    await waitFor(() => expect(screen.getByTestId("live-notes-text").textContent).toBe("No notes for this song."));
    const before = screen.getByTestId("live-notes-text").style.fontSize;
    for (let i = 0; i < 8; i++) await fireEvent.click(screen.getByTestId("live-notes-smaller"));
    expect(screen.getByTestId("live-notes-text").style.fontSize).not.toBe(before);
    for (let i = 0; i < 8; i++) await fireEvent.click(screen.getByTestId("live-notes-larger"));
    await fireEvent.click(screen.getByTestId("live-notes-toggle"));
    await screen.findByTestId("live-preset");
    store.setlists = { ...store.setlists, lists: store.setlists.lists.map((l) => ({ ...l, items: l.items.filter((i) => i.preset !== cur) })) };
    await fireEvent.click(await screen.findByTestId("live-notes-toggle"));
    expect((await screen.findByTestId("live-notes-text")).textContent).toBe("No notes for this song.");
    await fireEvent.keyDown(window, { key: "Escape" });
    await fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(store.view).not.toBe("live"));
  });
});
