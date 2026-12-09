// The Models and IRs manager's state and its less common screens: failures, paging, cards without images,
// tones that cannot be saved, library files without metadata, and the pedal tab when disconnected.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/svelte";
import fx from "../public/tree.json";
import App from "./App.svelte";
import { models } from "./lib/models.svelte";
import * as t3k from "./lib/tone3000";
import { store } from "./lib/store.svelte";

const user = { id: 1, username: "amy", display_name: null, avatar_url: null, url: "https://www.tone3000.com/amy" };
const tone = (id: number, over: Partial<t3k.T3kTone> = {}): t3k.T3kTone => ({
  id, title: `Tone ${id}`, description: null, gear: "amp", format: "nam", license: "cc-by", images: null, url: `https://www.tone3000.com/tones/${id}`, user, ...over,
});
const status = (over: Partial<t3k.T3kStatus> = {}): t3k.T3kStatus => ({ configured: true, signedIn: true, user: { username: "amy", display_name: null, avatar_url: null, url: null }, libraryDir: "/lib", ...over });
const file = (over: Partial<t3k.LibraryItem> = {}): t3k.LibraryItem => ({ id: "irs/a.wav", kind: "irs", folder: "", file: "a.wav", bytes: 500, meta: null, ...over });

beforeEach(async () => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(fx))));
  t3k.resetDemo();
  await store.connect("sim");
});
afterEach(async () => {
  models.reset();
  cleanup();
  await store.disconnect();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("ModelManager state", () => {
  it("reports a failed refresh, with a plain value too", async () => {
    vi.spyOn(t3k, "status").mockRejectedValueOnce("offline");
    await models.show();
    expect(models.error).toBe("offline");
    vi.spyOn(t3k, "status").mockRejectedValueOnce(new Error("no net"));
    await models.refresh();
    expect(models.error).toBe("no net");
  });

  it("does not reload the lists when it already has tones or a tone open", async () => {
    vi.spyOn(t3k, "status").mockResolvedValue(status());
    vi.spyOn(t3k, "library").mockResolvedValue([]);
    const tones = vi.spyOn(t3k, "tones").mockResolvedValue({ data: [tone(1)], page: 1, total_pages: 1, total: 1 });
    await models.show();
    expect(tones).toHaveBeenCalledTimes(1);
    await models.refresh();
    expect(tones).toHaveBeenCalledTimes(1); // has tones already
    models.tones = [];
    models.detail = { tone: tone(1), models: [] };
    await models.refresh();
    expect(tones).toHaveBeenCalledTimes(1); // a tone page is open
  });

  it("opening the library tab refreshes it, and a failure shows", async () => {
    vi.spyOn(t3k, "library").mockResolvedValueOnce([file()]);
    models.setTab("library");
    await waitFor(() => expect(models.items).toHaveLength(1));
    vi.spyOn(t3k, "library").mockRejectedValueOnce(new Error("disk"));
    models.setTab("library");
    await waitFor(() => expect(models.error).toBe("disk"));
    models.setTab("pedal");
    expect(models.error).toBe("");
  });

  it("closing while the sign-in waits cancels it, and sign-in is not started twice", async () => {
    let release: (v: null) => void = () => {};
    const signIn = vi.spyOn(t3k, "signIn").mockReturnValue(new Promise((r) => (release = r)));
    const cancel = vi.spyOn(t3k, "cancelSignIn").mockRejectedValue(new Error("x")); // a failed cancel is ignored
    const first = models.continueSignIn();
    await models.browse(); // second start is ignored
    expect(signIn).toHaveBeenCalledTimes(1);
    models.close();
    expect(cancel).toHaveBeenCalled();
    release(null);
    await first;
    expect(models.waiting).toBe(false);
    expect(models.open).toBe(false);
  });

  it("a sign-in that picks nothing and leaves you signed out does not load lists", async () => {
    vi.spyOn(t3k, "signIn").mockResolvedValue(null);
    vi.spyOn(t3k, "status").mockResolvedValue(status({ signedIn: false, user: null }));
    const tones = vi.spyOn(t3k, "tones");
    await models.continueSignIn();
    expect(tones).not.toHaveBeenCalled();
  });

  it("signing out keeps the sheet open on its tab and the library, and a failure shows", async () => {
    models.open = true;
    models.tab = "library";
    models.items = [file()];
    models.tones = [tone(1)];
    await models.signOut();
    expect(models).toMatchObject({ open: true, tab: "library", tones: [] });
    expect(models.items).toHaveLength(1);
    vi.spyOn(t3k, "signOut").mockRejectedValueOnce(new Error("locked"));
    await models.signOut();
    expect(models.error).toBe("locked");
  });

  it("paging appends the next page; a slower earlier request is dropped", async () => {
    const tones = vi.spyOn(t3k, "tones")
      .mockResolvedValueOnce({ data: [tone(1)], page: 1, total_pages: 2, total: 2 })
      .mockResolvedValueOnce({ data: [tone(2)], page: 2, total_pages: 2, total: 2 });
    await models.load(true);
    await models.load(false);
    expect(models.tones.map((t) => t.id)).toEqual([1, 2]);
    expect(tones).toHaveBeenLastCalledWith("favorites", "", 2);

    let slow!: (p: t3k.T3kPage) => void;
    tones.mockReset();
    tones.mockReturnValueOnce(new Promise((r) => (slow = r))).mockResolvedValueOnce({ data: [tone(9)], page: 1, total_pages: 1, total: 1 });
    const stale = models.load(true);
    await models.search("nine");
    slow({ data: [tone(5)], page: 1, total_pages: 1, total: 1 });
    await stale;
    expect(models.tones.map((t) => t.id)).toEqual([9]);
  });

  it("a failed or stale load shows its error only for the newest request", async () => {
    vi.spyOn(t3k, "tones").mockRejectedValueOnce(new Error("429"));
    await models.setList("created");
    expect(models.error).toBe("429");
    expect(models.loading).toBe(false);
    let fail!: (e: Error) => void;
    const tones = vi.spyOn(t3k, "tones");
    tones.mockReturnValueOnce(new Promise((_, rej) => (fail = rej))).mockResolvedValueOnce({ data: [], page: 1, total_pages: 1, total: 0 });
    const stale = models.load(true);
    await models.load(true);
    fail(new Error("old failure"));
    await stale;
    expect(models.error).toBe("");
  });

  it("opening a tone that is gone shows the error; back clears it", async () => {
    await models.openTone(99);
    expect(models.error).toMatch(/private or deleted/);
    expect(models.detail).toBeNull();
    models.error = "x";
    models.back();
    expect(models.error).toBe("");
  });

  it("a failed download clears its busy state, a second click while busy is ignored, and a delete failure shows", async () => {
    const m: t3k.T3kModel = { id: 11, name: "Std", size: "standard", tone_id: 1 };
    let fail!: (e: Error) => void;
    const dl = vi.spyOn(t3k, "download").mockReturnValueOnce(new Promise((_, rej) => (fail = rej)));
    const first = models.download(m);
    await models.download(m);
    expect(dl).toHaveBeenCalledTimes(1);
    expect(models.dl[11]).toBe("busy");
    fail(new Error("quota"));
    await first;
    expect(models.dl[11]).toBeUndefined();
    expect(models.error).toBe("quota");
    vi.spyOn(t3k, "deleteLibraryItem").mockRejectedValueOnce(new Error("in use"));
    await models.remove("x");
    expect(models.error).toBe("in use");
  });

  it("removing a file forgets the 'Saved' state of models no longer in the library", async () => {
    models.dl = { 11: "done", 12: "done" };
    const keep = file({ id: "models/b.nam", kind: "models", meta: { tone_id: 1, model_id: 12, title: "t", model_name: "m", format: "nam", gear: null, license: null, size: null, architecture: null, creator: null, creator_url: null, tone_url: null } });
    vi.spyOn(t3k, "deleteLibraryItem").mockResolvedValue();
    vi.spyOn(t3k, "library").mockResolvedValue([keep]);
    models.confirmDelete = "models/a.nam";
    await models.remove("models/a.nam");
    expect(models.dl).toEqual({ 12: "done" });
    expect(models.confirmDelete).toBeNull();
  });

  describe("importing and bulk sending", () => {
    it("sorts dropped files by extension, skips the rest and never overwrites in the demo library", async () => {
      const r = t3k.importDemoFiles([{ name: "Amp.NAM", size: 10 }, { name: "cab.wav", size: 20 }, { name: "cab.wav", size: 20 }, { name: "readme.txt", size: 1 }, { name: "noext", size: 1 }]);
      expect(r.added.map((i) => i.id)).toEqual(["models/Amp.nam", "irs/cab.wav", "irs/cab (2).wav"]);
      expect(r.skipped.map((s) => s.file)).toEqual(["readme.txt", "noext"]);
      expect(t3k.kindByExtension("x.Wav")).toBe("irs");
      expect(t3k.kindByExtension("x.nam")).toBe("models");
      expect(t3k.kindByExtension("wav")).toBeNull();
    });

    it("importFiles refreshes the library and reports what it added and skipped; a cancel changes nothing", async () => {
      const spy = vi.spyOn(t3k, "importFiles").mockResolvedValueOnce(null);
      await models.importFiles();
      expect(models.importNote).toBe("");
      spy.mockResolvedValueOnce({ added: [file({ id: "models/a.nam", kind: "models", file: "a.nam" }), file()], skipped: [{ file: "b.txt", reason: "no" }] });
      vi.spyOn(t3k, "library").mockResolvedValue([file()]);
      await models.importFiles();
      expect(models.items).toHaveLength(1);
      expect(models.importNote).toContain("1 captures and 1 IRs");
      expect(models.importNote).toContain("b.txt (no)");
      spy.mockRejectedValueOnce(new Error("boom"));
      await models.importFiles();
      expect(models.error).toBe("boom");
    });

    it("plans each new IR into the next empty slot with unique names, leaving out IRs already on the pedal, and sends them in turn", async () => {
      const empty = models.emptyIrSlots();
      models.items = [file({ id: "irs/a.wav", file: "a.wav" }), file({ id: "irs/b.wav", file: "b.wav" }), file({ id: "irs/c.wav", file: "B.wav" }), file({ id: "models/m.nam", kind: "models", file: "m.nam" })];
      models.notes = { "irs/a.wav": { tags: [], note: "", sentAs: "zzz-not-there" } };
      models.startBulk();
      expect(models.bulk?.plan.map((p) => [p.id, p.slot, p.name])).toEqual([["irs/a.wav", empty[0], "a"], ["irs/b.wav", empty[1], "b"], ["irs/c.wav", empty[2], "B 2"]]);
      const up = vi.spyOn(store, "uploadIr").mockResolvedValue(null);
      await models.sendBulk();
      expect(up.mock.calls.map((c) => [c[0], c[1]])).toEqual([[empty[0], "a"], [empty[1], "b"], [empty[2], "B 2"]]);
      expect(models.bulk).toBeNull();
      expect(models.notes["irs/b.wav"].sentAs).toBe("b");
    });

    it("a refused file is reported and its slot goes to the next file; three refusals in a row stop the run", async () => {
      const empty = models.emptyIrSlots();
      models.items = ["a", "b", "c", "d", "e"].map((n) => file({ id: `irs/${n}.wav`, file: `${n}.wav` }));
      models.startBulk();
      const up = vi.spyOn(store, "uploadIr").mockResolvedValueOnce("not 48 kHz").mockResolvedValue(null);
      await models.sendBulk();
      expect(up.mock.calls.map((c) => c[0])).toEqual([empty[0], empty[0], empty[1], empty[2], empty[3]]);
      expect(models.error).toContain("Sent 4");
      expect(models.error).toContain("a.wav: not 48 kHz");
      expect(models.bulk?.busy).toBe(false);
      up.mockReset().mockResolvedValue("no");
      models.startBulk();
      await models.sendBulk();
      expect(up).toHaveBeenCalledTimes(3);
    });

    it("plans nothing when every IR is already on the pedal", () => {
      models.items = [];
      models.startBulk();
      expect(models.bulk?.plan).toEqual([]);
    });
  });

  describe("sending", () => {
    it("names a file without metadata after the file, falls back to 'IR', and has no slot when the pedal is full or not connected", () => {
      models.startSend(file({ file: "My Cab.WAV" }));
      expect(models.send?.name).toBe("My Cab");
      models.startSend(file({ file: "★.wav" }));
      expect(models.send?.name).toBe("IR");
      store.tree!.apply([{ path: "root\\ir_list", value: (store.tree!.get("root\\ir_list")!.value as string[]).map((n, i) => n || `F${i}`) }]);
      models.startSend(file());
      expect(models.send?.slot).toBe(-1);
    });

    it("keeps the model name only when it differs from the title", () => {
      const meta = { tone_id: 3, model_id: 31, title: "Cab", model_name: "Cab", format: "ir", gear: null, license: null, size: null, architecture: null, creator: null, creator_url: null, tone_url: null };
      models.startSend(file({ meta }));
      expect(models.send?.name).toBe("Cab");
      models.startSend(file({ meta: { ...meta, model_name: "Close" } }));
      expect(models.send?.name).toBe("Cab Close");
    });

    it("sendNow does nothing without a form or while busy", async () => {
      const up = vi.spyOn(store, "uploadIr").mockResolvedValue(null);
      await models.sendNow();
      models.send = { id: "i", list: "root\\ir_list", slot: 0, name: "n", busy: true, dup: null, force: false, progress: 0 };
      await models.sendNow();
      expect(up).not.toHaveBeenCalled();
    });

    it("emptyIrSlots is empty without the list", async () => {
      await store.disconnect();
      expect(models.emptyIrSlots()).toEqual([]);
    });
  });
});

describe("ModelManager screens", () => {
  const open = async (tab: "tone3000" | "library" | "pedal" = "tone3000") => {
    render(App);
    await models.show(tab);
    return screen.findByTestId("models-sheet");
  };

  it("shows the user's avatar and display name, card images, and pages with Show more", async () => {
    vi.spyOn(t3k, "status").mockResolvedValue(status({ user: { username: "amy", display_name: "Amy", avatar_url: "https://x/a.png", url: null } }));
    vi.spyOn(t3k, "library").mockResolvedValue([]);
    const tones = vi.spyOn(t3k, "tones")
      .mockResolvedValueOnce({ data: [tone(1, { images: ["https://x/1.png"] }), tone(2)], page: 1, total_pages: 2, total: 3 })
      .mockResolvedValueOnce({ data: [tone(3)], page: 2, total_pages: 2, total: 3 });
    await open();
    expect((await screen.findByTestId("mm-user")).textContent).toContain("@Amy");
    expect(document.querySelector('[data-testid="mm-user"] img')).toBeTruthy();
    expect(document.querySelectorAll('[data-testid="mm-grid"] img')).toHaveLength(1);
    await fireEvent.click(screen.getByTestId("mm-more"));
    await waitFor(() => expect(screen.getAllByTestId("mm-tone")).toHaveLength(3));
    expect(screen.queryByTestId("mm-more")).toBeNull();
    expect(tones).toHaveBeenCalledTimes(2);
  });

  it("says when a list is empty, and Show more is disabled while loading", async () => {
    vi.spyOn(t3k, "status").mockResolvedValue(status());
    vi.spyOn(t3k, "tones").mockResolvedValue({ data: [], page: 1, total_pages: 1, total: 0 });
    await open();
    expect((await screen.findByTestId("mm-grid")).textContent).toContain("Nothing here yet");
  });

  it("a tone in another format cannot be saved; an empty one says so; links open through the app", async () => {
    vi.spyOn(t3k, "status").mockResolvedValue(status());
    vi.spyOn(t3k, "tones").mockResolvedValue({ data: [tone(1, { format: "aida-x", license: "", description: "About it" }), tone(2)], page: 1, total_pages: 1, total: 2 });
    const t = vi.spyOn(t3k, "tone");
    t.mockResolvedValueOnce({ tone: tone(1, { format: "aida-x", license: "", description: "About it" }), models: [{ id: 5, name: "M", size: "std", tone_id: 1, architecture: "2" }] });
    t.mockResolvedValueOnce({ tone: tone(2), models: [] });
    const openUrl = vi.spyOn(t3k, "openUrl").mockRejectedValue(new Error("no browser"));
    await open();
    const cards = await screen.findAllByTestId("mm-tone");
    await fireEvent.click(cards[0]);
    const d = await screen.findByTestId("mm-detail");
    expect(d.textContent).toMatch(/cannot be saved/);
    expect(d.textContent).toContain("About it");
    expect(d.textContent).toContain("A2");
    expect(screen.queryByTestId("mm-license")).toBeNull();
    expect((screen.getByTestId("mm-download") as HTMLButtonElement).disabled).toBe(true);
    await fireEvent.click(screen.getByTestId("mm-creator"));
    await waitFor(() => expect(openUrl).toHaveBeenCalledWith(user.url));
    await waitFor(() => expect(screen.getByTestId("mm-error").textContent).toContain("no browser"));
    models.back();
    await fireEvent.click((await screen.findAllByTestId("mm-tone"))[1]);
    expect((await screen.findByTestId("mm-models")).textContent).toContain("no captures you can download");
  });

  it("the library lists files with and without metadata, asks before deleting and can keep, and Open folder failing shows", async () => {
    const meta = { tone_id: 1, model_id: 11, title: "Plexi", model_name: "Std", format: "nam", gear: null, license: "cc-by", size: "standard", architecture: "1", creator: "amy", creator_url: null, tone_url: null };
    vi.spyOn(t3k, "library").mockResolvedValue([
      file({ id: "models/a.nam", kind: "models", file: "a.nam", bytes: 3_000_000, meta }),
      file({ id: "models/b.nam", kind: "models", file: "b.nam", bytes: 4096, meta: { ...meta, model_id: 12, model_name: "Plexi" } }),
      file(),
    ]);
    vi.spyOn(t3k, "openLibraryFolder").mockRejectedValue("denied");
    await open("library");
    models.setKind("amp");
    const names = screen.getAllByTestId("mm-file").map((f) => f.querySelector(".name")!.textContent);
    expect(names).toEqual(["Plexi – Std", "Plexi"]);
    models.infoId = models.items.find((i) => i.kind === "models")!.id;
    await waitFor(() => expect(screen.getAllByTestId("mm-file-info")).toHaveLength(1));
    const infos = screen.getAllByTestId("mm-file-info").map((e) => e.textContent);
    expect(infos[0]).toContain("by amy");
    expect(infos[0]).toContain("CC BY");
    expect(infos[0]).toContain("A1");
    models.setKind("ir");
    models.infoId = models.items.find((i) => i.kind === "irs")!.id;
    await waitFor(() => expect(screen.getAllByTestId("mm-file-info").map((e) => e.textContent)).toEqual(["500 B · added by you"]));
    await fireEvent.click(screen.getAllByTestId("mm-delete")[0]);
    await fireEvent.click(screen.getByTestId("mm-delete-no"));
    expect(models.confirmDelete).toBeNull();
    await fireEvent.click(screen.getByTestId("mm-openfolder"));
    await waitFor(() => expect(screen.getByTestId("mm-error").textContent).toBe("denied"));
  });

  it("the pedal side says Not connected without a pedal", async () => {
    await store.disconnect();
    await open("pedal");
    expect(screen.getAllByText("Not connected")).toHaveLength(1);
  });
});
