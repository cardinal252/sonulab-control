// The Models and IRs manager: sign-in splash, TONE3000 lists and detail, downloads into the library,
// deleting, the read-only pedal tab, and its entry points. Runs against the in-memory browser demo.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/svelte";
import fx from "../public/tree.json";
import App from "./App.svelte";
import ModelRow from "./components/ModelRow.svelte";
import { models } from "./lib/models.svelte";
import { librarySheet } from "./lib/librarysheet.svelte";
import * as t3k from "./lib/tone3000";
import * as api from "./lib/api";
import { store } from "./lib/store.svelte";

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

/** Open the sheet: TONE3000, or the library beside the pedal's lists (on the IR list unless another is named). */
const open = async (tab: "tone3000" | "library" | "pedal" = "tone3000", kind: "amp" | "drive" | "ir" = "ir") => {
  render(App);
  await models.show(tab);
  if (tab !== "tone3000") models.setKind(kind);
  return screen.findByTestId("models-sheet");
};

describe("labels and helpers", () => {
  it("names gear, formats and licences the way TONE3000 lists them", () => {
    expect(t3k.gearLabel("amp-cab")).toBe("Amp + Cab");
    expect(t3k.gearLabel("pedal", "ir")).toBe("Cabinet");
    expect(t3k.formatLabel("nam")).toBe("NAM");
    expect(t3k.licenseLabel("cc-by-nc")).toBe("CC BY-NC");
    expect(t3k.licenseLabel(null)).toBe("");
    expect(t3k.creatorName({ username: "u", display_name: "Verified" })).toBe("Verified");
    expect(t3k.creatorName({ username: "u", display_name: null })).toBe("u");
    expect(t3k.fmtBytes(2_400_000)).toBe("2.3 MB");
    expect(t3k.usable("nam") && t3k.usable("ir") && !t3k.usable("aida-x")).toBe(true);
  });
});

describe("sign-in and browsing", () => {
  it("shows the partnership splash first, then the user's tones after Continue", async () => {
    await open();
    expect(screen.getByTestId("mm-splash").textContent).toMatch(/partnered with TONE3000.*Neural Amp Modeler/s);
    await fireEvent.click(screen.getByTestId("mm-continue"));
    expect((await screen.findByTestId("mm-user")).textContent).toContain("@demo");
    expect(await screen.findAllByTestId("mm-tone")).toHaveLength(2); // favorites
    await fireEvent.click(screen.getByTestId("mm-list-created"));
    await waitFor(() => expect(screen.getAllByTestId("mm-tone")).toHaveLength(1));
    expect(screen.getByTestId("mm-tone").textContent).toMatch(/4x12 Greenback.*Cabinet.*IR/s);
  });

  it("searches within a list", async () => {
    await open();
    await fireEvent.click(screen.getByTestId("mm-continue"));
    await screen.findAllByTestId("mm-tone");
    await fireEvent.change(screen.getByTestId("mm-search"), { target: { value: "screamer" } });
    await waitFor(() => expect(screen.getAllByTestId("mm-tone")).toHaveLength(1));
    expect(screen.getByTestId("mm-tone").textContent).toContain("Tube Screamer");
  });

  it("Browse TONE3000 lands on the picked tone's page", async () => {
    await open();
    await fireEvent.click(screen.getByTestId("mm-continue"));
    await screen.findByTestId("mm-browse");
    const spy = vi.spyOn(t3k, "signIn");
    await fireEvent.change(screen.getByTestId("mm-arch"), { target: { value: "2" } });
    await fireEvent.change(screen.getByTestId("mm-format"), { target: { value: "nam" } });
    await fireEvent.click(screen.getByTestId("mm-browse"));
    expect(await screen.findByTestId("mm-detail")).toBeTruthy();
    expect(spy).toHaveBeenCalledWith({ select: true, format: "nam", architecture: "2" });
    expect(screen.getByTestId("mm-title").textContent).toContain("Plexi Crunch");
  });

  it("says so when the build has no TONE3000 key", async () => {
    vi.spyOn(t3k, "status").mockResolvedValue({ configured: false, signedIn: false, user: null, libraryDir: "x" });
    await open();
    expect(screen.getByTestId("mm-unconfigured")).toBeTruthy();
    expect(screen.queryByTestId("mm-continue")).toBeNull();
  });

  it("shows a failed sign-in and lets the user cancel while waiting", async () => {
    vi.spyOn(t3k, "signIn").mockRejectedValueOnce(new Error("You declined the sign-in."));
    await open();
    await fireEvent.click(screen.getByTestId("mm-continue"));
    expect((await screen.findByTestId("mm-error")).textContent).toContain("You declined the sign-in.");
    expect(screen.getByTestId("mm-continue")).toBeTruthy(); // can try again

    let release: (v: null) => void = () => {};
    vi.spyOn(t3k, "signIn").mockReturnValueOnce(new Promise((r) => (release = r)));
    const cancel = vi.spyOn(t3k, "cancelSignIn").mockResolvedValue();
    await fireEvent.click(screen.getByTestId("mm-continue"));
    expect(await screen.findByTestId("mm-waiting")).toBeTruthy();
    await fireEvent.click(screen.getByTestId("mm-cancel"));
    expect(cancel).toHaveBeenCalled();
    release(null);
    await waitFor(() => expect(screen.queryByTestId("mm-waiting")).toBeNull());
  });

  it("signs out back to the splash", async () => {
    await open();
    await fireEvent.click(screen.getByTestId("mm-continue"));
    await fireEvent.click(await screen.findByTestId("mm-signout"));
    expect(await screen.findByTestId("mm-splash")).toBeTruthy();
  });
});

describe("tone page and downloads", () => {
  const openTone = async (title: RegExp) => {
    await open();
    await fireEvent.click(screen.getByTestId("mm-continue"));
    const card = (await screen.findAllByTestId("mm-tone")).find((c) => title.test(c.textContent ?? ""))!;
    await fireEvent.click(card);
    return screen.findByTestId("mm-detail");
  };

  it("credits the creator and licence, and downloads a model into the library", async () => {
    await openTone(/Tube Screamer/);
    expect(screen.getByTestId("mm-creator").textContent).toContain("@Tube Fan");
    expect(screen.getByTestId("mm-license").textContent).toContain("CC BY-NC");
    await fireEvent.click(screen.getByTestId("mm-download"));
    expect(await screen.findByTestId("mm-saved")).toBeTruthy();
    await models.show("library");
    models.setKind("amp");
    const file = await screen.findByTestId("mm-file");
    expect(file.textContent).toMatch(/Tube Screamer – Drive 5/);
    await fireEvent.click(within(file).getByTestId("mm-info-toggle"));
    expect(within(file).getByTestId("mm-file-info").textContent).toBe("2.3 MB · by Tube Fan · CC BY-NC · standard · A1");
  });

  it("shows models already in the library as Saved", async () => {
    await t3k.download(1, 11);
    await openTone(/Plexi/);
    const rows = within(screen.getByTestId("mm-models")).getAllByRole("listitem");
    expect(rows[0].textContent).toContain("Saved");
    expect((within(rows[1]).getByTestId("mm-download") as HTMLButtonElement).disabled).toBe(false);
  });

  it("reports a failed download and lets the user retry", async () => {
    vi.spyOn(t3k, "download").mockRejectedValueOnce(new Error("Download failed (HTTP 500)."));
    await openTone(/Tube Screamer/);
    await fireEvent.click(screen.getByTestId("mm-download"));
    expect((await screen.findByTestId("mm-error")).textContent).toContain("HTTP 500");
    expect((screen.getByTestId("mm-download") as HTMLButtonElement).disabled).toBe(false);
  });

  it("will not save a format the pedal cannot use", async () => {
    vi.spyOn(t3k, "tone").mockResolvedValue({
      tone: { ...(await t3k.tone(1)).tone, id: 99, title: "AIDA tone", format: "aida-x" },
      models: [{ id: 990, name: "m", size: "standard", tone_id: 99 }],
    });
    await openTone(/Plexi/);
    expect(screen.getByTestId("mm-detail").textContent).toMatch(/only uses NAM captures and IRs/);
    expect((screen.getByTestId("mm-download") as HTMLButtonElement).disabled).toBe(true);
  });

  it("goes back to the list", async () => {
    await openTone(/Plexi/);
    await fireEvent.click(screen.getByTestId("mm-back"));
    expect(await screen.findByTestId("mm-grid")).toBeTruthy();
  });

  it("opens creator and tone links through the system browser, not the webview", async () => {
    const open = vi.spyOn(t3k, "openUrl").mockResolvedValue();
    await openTone(/Plexi/);
    await fireEvent.click(screen.getByTestId("mm-creator"));
    expect(open).toHaveBeenCalledWith("https://www.tone3000.com/");
  });
});

describe("library", () => {
  it("lists models and IRs apart, asks before deleting, and deletes", async () => {
    await t3k.download(1, 11);
    await t3k.download(3, 31);
    await open("library", "ir");
    expect(within(screen.getByTestId("mm-files-irs")).getAllByTestId("mm-file")).toHaveLength(1);
    expect(screen.queryByTestId("mm-files-models")).toBeNull(); // models show on the amp and drive tabs
    await fireEvent.click(screen.getByTestId("mm-kind-amp"));
    expect(within(screen.getByTestId("mm-files-models")).getAllByTestId("mm-file")).toHaveLength(1);
    expect(screen.queryByTestId("mm-files-irs")).toBeNull();

    const row = within(screen.getByTestId("mm-files-models")).getByTestId("mm-file");
    await fireEvent.click(within(row).getByTestId("mm-delete"));
    await fireEvent.click(within(row).getByTestId("mm-delete-no"));
    expect(within(screen.getByTestId("mm-files-models")).getAllByTestId("mm-file")).toHaveLength(1);

    await fireEvent.click(within(row).getByTestId("mm-delete"));
    await fireEvent.click(within(row).getByTestId("mm-delete-yes"));
    await waitFor(() => expect(within(screen.getByTestId("mm-files-models")).queryAllByTestId("mm-file")).toHaveLength(0));
    await fireEvent.click(screen.getByTestId("mm-kind-ir"));
    expect(within(screen.getByTestId("mm-files-irs")).getAllByTestId("mm-file")).toHaveLength(1);
  });

  it("deleting makes the model downloadable again", async () => {
    await t3k.download(2, 21);
    await open("library");
    await models.remove((await t3k.library())[0].id);
    expect(models.items).toHaveLength(0);
    expect(models.inLibrary({ id: 21, name: "", size: "", tone_id: 2 })).toBe(false);
  });
});

describe("names for the pedal", () => {
  it("keeps plain printable characters, at most 32, with no edge spaces", () => {
    expect(t3k.pedalName("  4x12  Greenback  ")).toBe("4x12 Greenback");
    expect(t3k.pedalName("Café Crème ★")).toBe("Cafe Creme");
    expect(t3k.pedalName("x".repeat(40))).toHaveLength(32);
    expect(t3k.pedalName("a".repeat(31) + " b")).toBe("a".repeat(31));
    expect(t3k.pedalName("★★★")).toBe("");
  });
});

describe("sending an IR to the pedal", () => {
  const irList = () => store.tree!.get("root\\ir_list")!.value as string[];
  const withIr = async () => {
    store.setEditing(true);
    await t3k.download(3, 31); // the demo's IR
    return open("library");
  };

  it("sends an IR into the chosen empty slot under a pedal-safe name", async () => {
    await withIr();
    await fireEvent.click(screen.getByTestId("mm-send"));
    const form = screen.getByTestId("mm-sendform");
    const slot = within(form).getByTestId("mm-send-slot") as HTMLSelectElement;
    const empties = irList().flatMap((n, i) => (n ? [] : [i]));
    expect(Array.from(slot.options).map((o) => o.value)).toEqual(empties.map(String));
    expect((within(form).getByTestId("mm-send-name") as HTMLInputElement).value).toBe("4x12 Greenback SM57 close");
    const before = irList().filter(Boolean).length;
    await fireEvent.click(within(form).getByTestId("mm-send-go"));
    await waitFor(() => expect(screen.queryByTestId("mm-sendform")).toBeNull());
    expect(irList()[empties[0]]).toBe("4x12 Greenback SM57 close");
    expect(irList().filter(Boolean)).toHaveLength(before + 1);
    expect(store.notice).toContain("Sent “4x12 Greenback SM57 close”");
    // the library file is still there, and the pedal's list now shows on the pedal tab
    expect(models.items).toHaveLength(1);
    expect(screen.getByTestId("mm-slots").textContent).toContain(`${before + 1} of`); // the pedal side of the same screen
  });

  it("adds several files at once by extension, then sends every new IR into empty slots in one go", async () => {
    store.setEditing(true);
    vi.spyOn(t3k, "importFiles").mockImplementation(async () => t3k.importDemoFiles([{ name: "one.wav", size: 5 }, { name: "two.WAV", size: 5 }, { name: "amp.nam", size: 5 }, { name: "x.zip", size: 5 }]));
    await open("library");
    await fireEvent.click(screen.getByTestId("mm-import"));
    await waitFor(() => expect(screen.getByTestId("mm-import-note").textContent).toContain("1 captures and 2 IRs"));
    expect(screen.getByTestId("mm-import-note").textContent).toContain("x.zip");
    expect(within(screen.getByTestId("mm-files-irs")).getAllByTestId("mm-file")).toHaveLength(2);
    await fireEvent.click(screen.getByTestId("mm-kind-amp"));
    expect(within(screen.getByTestId("mm-files-models")).getAllByTestId("mm-file")).toHaveLength(1);
    await fireEvent.click(screen.getByTestId("mm-kind-ir"));
    const before = irList().filter(Boolean).length;
    await fireEvent.click(screen.getByTestId("mm-bulk-start-irs"));
    await fireEvent.click(screen.getByTestId("mm-bulk-go"));
    await waitFor(() => expect(screen.queryByTestId("mm-bulk")).toBeNull());
    expect(irList().filter(Boolean)).toHaveLength(before + 2);
    expect(irList()).toContain("one");
    expect(irList()).toContain("two");
    expect(screen.queryByTestId("mm-bulk-start-irs")).toBeNull(); // nothing new left, so the button is not shown
  });

  it("moves files into a folder, groups them under a folder header and folds it shut", async () => {
    store.setEditing(true);
    t3k.importDemoFiles([{ name: "a.wav", size: 1 }, { name: "b.wav", size: 1 }, { name: "c.wav", size: 1 }]);
    await open("library");
    const [a, b] = screen.getAllByTestId("mm-select");
    await fireEvent.click(a);
    await fireEvent.click(b);
    await fireEvent.click(screen.getByTestId("mm-move-selected"));
    await fireEvent.input(screen.getByTestId("mm-move-folder"), { target: { value: "Marshall" } });
    await fireEvent.click(screen.getByTestId("mm-move-go"));
    await waitFor(() => expect(screen.getByTestId("mm-folder").textContent).toContain("Marshall"));
    expect(models.items.filter((i) => i.folder === "Marshall").map((i) => i.id)).toEqual(["irs/Marshall/a.wav", "irs/Marshall/b.wav"]);
    expect(screen.getAllByTestId("mm-file")).toHaveLength(3);
    await fireEvent.click(screen.getByTestId("mm-folder-toggle"));
    expect(screen.getAllByTestId("mm-file")).toHaveLength(1); // only c.wav, which has no folder
    await fireEvent.click(screen.getByTestId("mm-folder-toggle"));
    // one file back out to the top
    await fireEvent.click(screen.getAllByTestId("mm-move")[1]);
    await fireEvent.click(screen.getByTestId("mm-move-go"));
    await waitFor(() => expect(models.items.filter((i) => i.folder === "Marshall")).toHaveLength(1));
  });

  it("shows Adding… and ignores a second click while files are being copied in", async () => {
    store.setEditing(true);
    let done!: () => void;
    const spy = vi.spyOn(t3k, "importFiles").mockImplementation(() => new Promise((r) => { done = () => r({ added: [], skipped: [{ file: "p.zip", reason: "No .nam models or .wav IRs in this zip" }] }); }));
    await open("library");
    await fireEvent.click(screen.getByTestId("mm-import"));
    await waitFor(() => expect(screen.getByTestId("mm-import").textContent).toBe("Adding…"));
    expect((screen.getByTestId("mm-import") as HTMLButtonElement).disabled).toBe(true);
    await models.importFiles(); // a second call while busy does nothing
    expect(spy).toHaveBeenCalledTimes(1);
    done();
    await waitFor(() => expect(screen.getByTestId("mm-import-note").textContent).toContain("p.zip"));
    expect(screen.getByTestId("mm-import").textContent).toBe("Add files…");
  });

  it("offers another name when the pedal already has that one, and the slot you pick", async () => {
    await withIr();
    await fireEvent.click(screen.getByTestId("mm-send"));
    const empties = irList().flatMap((n, i) => (n ? [] : [i]));
    await fireEvent.change(screen.getByTestId("mm-send-slot"), { target: { value: String(empties[3]) } });
    await fireEvent.click(screen.getByTestId("mm-send-go"));
    await waitFor(() => expect(irList()[empties[3]]).toBe("4x12 Greenback SM57 close"));
    await waitFor(() => expect(screen.queryByTestId("mm-sendform")).toBeNull()); // the first send has finished
    await fireEvent.click(screen.getByTestId("mm-send"));
    expect((screen.getByTestId("mm-send-name") as HTMLInputElement).value).toBe("4x12 Greenback SM57 close 2");
  });

  it("can be cancelled without sending anything", async () => {
    await withIr();
    const before = [...irList()];
    await fireEvent.click(screen.getByTestId("mm-send"));
    await fireEvent.click(screen.getByTestId("mm-send-cancel"));
    expect(screen.queryByTestId("mm-sendform")).toBeNull();
    expect(irList()).toEqual(before);
  });

  it("is switched off while editing is locked, saying why", async () => {
    await withIr();
    store.setEditing(false);
    await waitFor(() => expect((screen.getByTestId("mm-send") as HTMLButtonElement).disabled).toBe(true));
    expect(screen.getByTestId("mm-send").getAttribute("title")).toContain("editing on");
  });

  it("is allowed on a real pedal (confirmed over USB 2026-12-06), still needing editing on", async () => {
    await withIr();
    store.source = "usb";
    await waitFor(() => expect((screen.getByTestId("mm-send") as HTMLButtonElement).disabled).toBe(false));
    store.editing = false;
    await waitFor(() => expect(screen.getByTestId("mm-send").getAttribute("title")).toContain("editing on"));
    store.editing = true;
  });

  it("shows the backend's reason and keeps the form open", async () => {
    await withIr();
    vi.spyOn(api, "uploadIr").mockRejectedValueOnce(new Error("this IR is 44100 Hz; only 48 kHz files are supported so far"));
    await fireEvent.click(screen.getByTestId("mm-send"));
    await fireEvent.click(screen.getByTestId("mm-send-go"));
    expect((await screen.findByTestId("mm-error")).textContent).toContain("44100 Hz");
    expect(screen.getByTestId("mm-sendform")).toBeTruthy();
    expect((screen.getByTestId("mm-send-go") as HTMLButtonElement).disabled).toBe(false); // can retry
  });

  it("says so when the pedal has no empty IR slot, and the demo backend refuses a bad request", async () => {
    await withIr();
    const list = [...irList()];
    const free = list.findIndex((n) => !n);
    store.tree!.apply([{ path: "root\\ir_list", value: list.map((n, i) => n || `Full ${i}`) }]);
    store.rev++;
    await fireEvent.click(screen.getByTestId("mm-send"));
    expect(screen.getByTestId("mm-sendform").textContent).toContain("no empty IR slots");
    expect(screen.queryByTestId("mm-send-go")).toBeNull();
    // the demo backend (its own copy of the list) refuses a taken slot, a bad name, a clash and a missing slot
    await expect(api.uploadIr(0, "X", "irs/a.wav")).rejects.toThrow(/already holds/);
    await expect(api.uploadIr(free, "", "irs/a.wav")).rejects.toThrow(/1 to 32/);
    await expect(api.uploadIr(free, "y".repeat(33), "irs/a.wav")).rejects.toThrow(/1 to 32/);
    await expect(api.uploadIr(free, list[0].toUpperCase(), "irs/a.wav")).rejects.toThrow(/already an IR called/);
    await expect(api.uploadIr(999, "Fine", "irs/a.wav")).rejects.toThrow(/no IR slot/);
  });

  it("sends a model into the amp list, or the drive list for a pedal tone, and bulk-sends the new models", async () => {
    store.setEditing(true);
    await t3k.download(1, 11); // an amp
    await t3k.download(2, 21); // a pedal
    await open("library", "amp");
    const names = (l: string) => store.tree!.get(l)!.value as string[];
    const ampBefore = names("root\\nam_amp").filter(Boolean).length, driveBefore = names("root\\nam_drive").filter(Boolean).length;
    const rows = within(screen.getByTestId("mm-files-models")).getAllByTestId("mm-file");
    expect(rows).toHaveLength(2); // every model file is listed beside the amp and the drive list
    const plexi = rows.find((r) => r.textContent!.includes("Plexi"))!;
    await fireEvent.click(within(plexi).getByTestId("mm-send"));
    expect((screen.getByTestId("mm-send-list") as HTMLSelectElement).value).toBe("root\\nam_amp");
    const slot = screen.getByTestId("mm-send-slot") as HTMLSelectElement;
    expect(Array.from(slot.options).map((o) => Number(o.value))).toEqual(models.emptySlots("root\\nam_amp"));
    await fireEvent.click(screen.getByTestId("mm-send-go"));
    await waitFor(() => expect(screen.queryByTestId("mm-sendform")).toBeNull());
    expect(names("root\\nam_amp").filter(Boolean)).toHaveLength(ampBefore + 1);
    expect(names("root\\nam_amp")).toContain("Plexi Crunch Standard");
    // on the drive tab a bulk send puts what is left (the pedal tone) in the drive list
    await fireEvent.click(screen.getByTestId("mm-kind-drive"));
    await fireEvent.click(screen.getByTestId("mm-bulk-start-models"));
    await fireEvent.click(screen.getByTestId("mm-bulk-go"));
    await waitFor(() => expect(screen.queryByTestId("mm-bulk")).toBeNull());
    expect(names("root\\nam_drive").filter(Boolean)).toHaveLength(driveBefore + 1);
    expect(names("root\\nam_drive")).toContain("Tube Screamer Drive 5");
    expect(names("root\\nam_amp").filter(Boolean)).toHaveLength(ampBefore + 1); // the amp was not sent twice
  });

  it("allows sending a model on a real pedal once editing is on, and blocks it while editing is locked", async () => {
    store.setEditing(true);
    await t3k.download(1, 11);
    await open("library", "amp");
    store.source = "usb";
    await waitFor(() => expect((screen.getByTestId("mm-send") as HTMLButtonElement).disabled).toBe(false));
    store.setEditing(false);
    await waitFor(() => expect((screen.getByTestId("mm-send") as HTMLButtonElement).disabled).toBe(true));
    store.source = "sim";
  });
});

describe("on the pedal", () => {
  const rowsOf = () => within(screen.getByTestId("mm-pedal-list"));
  const dt = () => ({ dataTransfer: { setData: () => {}, effectAllowed: "" } });

  it("shows the library and the pedal's list side by side, a tab each for amp models, drive models and IRs", async () => {
    await open("pedal", "amp");
    expect(screen.getByTestId("mm-pane-library")).toBeTruthy();
    expect(screen.getByTestId("mm-pane-pedal")).toBeTruthy();
    const amps = store.tree!.get("root\\nam_amp")!.value as string[];
    expect(screen.getByTestId("mm-slots").textContent).toBe(`${amps.filter(Boolean).length} of ${amps.length} slots used`);
    expect(screen.getByTestId("mm-kind-amp").textContent).toContain(`${amps.filter(Boolean).length}/${amps.length}`);
    expect(screen.getByTestId("mm-pedal-note").textContent).toMatch(/Use loads a capture/);
    const bar = screen.getByTestId("mm-cap");
    expect(bar.getAttribute("aria-valuenow")).toBe(String(amps.filter(Boolean).length));
    expect(bar.getAttribute("aria-valuemax")).toBe(String(amps.length));
    for (const [k, list] of [["drive", "root\\nam_drive"], ["ir", "root\\ir_list"]] as const) {
      await fireEvent.click(screen.getByTestId(`mm-kind-${k}`));
      const l = store.tree!.get(list)!.value as string[];
      expect(screen.getByTestId("mm-slots").textContent).toBe(`${l.filter(Boolean).length} of ${l.length} slots used`);
    }
  });

  it("lists every slot with its number, filters by name, and shows empty slots", async () => {
    await open("pedal", "amp");
    const amps = store.tree!.get("root\\nam_amp")!.value as string[];
    const used = amps.filter(Boolean);
    expect(rowsOf().getAllByTestId("mm-pedal-row")).toHaveLength(used.length);
    expect(rowsOf().getAllByTestId("mm-pedal-empty")).toHaveLength(amps.length - used.length);
    await fireEvent.input(screen.getByTestId("mm-filter"), { target: { value: used[0].toLowerCase() } });
    await waitFor(() => expect(rowsOf().getAllByTestId("mm-pedal-row").length).toBeGreaterThan(0));
    for (const r of rowsOf().getAllByTestId("mm-pedal-row")) expect(r.textContent!.toLowerCase()).toContain(used[0].toLowerCase());
    expect(rowsOf().queryAllByTestId("mm-pedal-empty")).toHaveLength(0);
  });

  it("renames, reorders and deletes entries on the pedal, and copies a model off it into the library's From pedal folder", async () => {
    store.setEditing(true);
    await open("pedal", "amp");
    const names = () => store.tree!.get("root\\nam_amp")!.value as string[];
    const first = names()[0];
    const second = names()[1];
    const row = (n: string) => rowsOf().getAllByTestId("mm-pedal-row").find((r) => within(r).queryByText(n))!;
    // rename
    await fireEvent.click(within(row(first)).getByTestId("mm-pedal-rename"));
    await fireEvent.input(screen.getByTestId("mm-rename-input"), { target: { value: "Fresh Name" } });
    await fireEvent.click(screen.getByTestId("mm-rename-go"));
    await waitFor(() => expect(names()[0]).toBe("Fresh Name"));
    await waitFor(() => expect(models.pedalBusy).toBe(false));
    // reorder by dragging: the first row is dropped on the second
    await fireEvent.dragStart(row("Fresh Name"));
    await fireEvent.dragOver(row(second));
    await fireEvent.drop(row(second));
    await waitFor(() => expect(names().slice(0, 2)).toEqual([second, "Fresh Name"]));
    await waitFor(() => expect(models.pedalBusy).toBe(false));
    expect(models.pedalDrag).toBeNull();
    expect(screen.queryAllByTestId("mm-pedal-up")).toHaveLength(0); // no arrow buttons any more
    // copy off the pedal
    await fireEvent.click(within(row("Fresh Name")).getByTestId("mm-pedal-download"));
    await waitFor(() => expect(models.items.some((i) => i.folder === "From pedal" && i.file.startsWith("Fresh Name"))).toBe(true));
    expect(screen.getByTestId("mm-import-note").textContent).toContain("Fresh Name");
    await waitFor(() => expect(models.pedalBusy).toBe(false));
    // delete asks first
    await fireEvent.click(within(row("Fresh Name")).getByTestId("mm-pedal-delete"));
    await fireEvent.click(screen.getByTestId("mm-pedal-delete-no"));
    expect(names()).toContain("Fresh Name");
    await fireEvent.click(within(row("Fresh Name")).getByTestId("mm-pedal-delete"));
    await fireEvent.click(screen.getByTestId("mm-pedal-delete-yes"));
    await waitFor(() => expect(names()).not.toContain("Fresh Name"));
  });

  it("offers no copy-off for IRs, allows edits on a real connection with editing on, and always allows copying a model off", async () => {
    store.setEditing(true);
    await open("pedal", "ir");
    expect(screen.queryAllByTestId("mm-pedal-download")).toHaveLength(0);
    expect(screen.getAllByTestId("mm-pedal-rename").length).toBeGreaterThan(0);
    store.source = "usb";
    await waitFor(() => expect((screen.getAllByTestId("mm-pedal-rename")[0] as HTMLButtonElement).disabled).toBe(false)); // IRs: confirmed on a pedal
    await fireEvent.click(screen.getByTestId("mm-kind-drive"));
    expect((screen.getAllByTestId("mm-pedal-delete")[0] as HTMLButtonElement).disabled).toBe(false); // drive models: confirmed too
    expect((screen.getAllByTestId("mm-pedal-download")[0] as HTMLButtonElement).disabled).toBe(false);
    store.source = "usb";
    store.editing = false; // the padlock still blocks every edit, but not the copy-off
    await waitFor(() => expect((screen.getAllByTestId("mm-pedal-delete")[0] as HTMLButtonElement).disabled).toBe(true));
    expect((screen.getAllByTestId("mm-pedal-download")[0] as HTMLButtonElement).disabled).toBe(false);
    store.source = "sim";
  });

  it("Use loads a capture into the editor's amp and marks the one in use (Revert, as it is not the preset's own)", async () => {
    store.setEditing(true);
    await open("pedal", "amp");
    const amps = (store.tree!.get("root\\nam_amp")!.value as string[]).filter(Boolean);
    const picker = [...store.tree!.nodes.values()].find((n) => n.type === "plist" && n.meta.ref === "root\\nam_amp")!;
    const other = amps.find((n) => n !== picker.value)!;
    const row = rowsOf().getAllByTestId("mm-pedal-row").find((r) => r.textContent!.includes(other))!;
    await fireEvent.click(within(row).getByTestId("mm-use"));
    await waitFor(() => expect(store.tree!.get(picker.path)!.value).toBe(other));
    await waitFor(() => expect(rowsOf().queryAllByText("Revert").length).toBeGreaterThan(0));
  });

  it("marks the model in use green when it is the preset's own, and orange when it is not; orange puts the saved one back", async () => {
    store.setEditing(true);
    await open("pedal", "amp");
    const amps = (store.tree!.get("root\\nam_amp")!.value as string[]).filter(Boolean);
    const picker = [...store.tree!.nodes.values()].find((n) => n.type === "plist" && n.meta.ref === "root\\nam_amp")!;
    const saved = String(picker.value);
    expect(screen.getAllByTestId("mm-inuse")[0].className).toContain("same");
    expect(screen.getAllByTestId("mm-inuse")[0].textContent).toBe("In use");
    const other = amps.find((n) => n !== saved)!;
    await store.selectModel(picker.path, other);
    await waitFor(() => expect(screen.getAllByTestId("mm-inuse")[0].className).toContain("changed"));
    expect(screen.getAllByTestId("mm-inuse")[0].textContent).toBe("Revert");
    await fireEvent.click(screen.getAllByTestId("mm-inuse")[0]);
    await waitFor(() => expect(store.tree!.get(picker.path)!.value).toBe(saved));
    await waitFor(() => expect(screen.getAllByTestId("mm-inuse")[0].className).toContain("same"));
    expect(screen.queryByTestId("mm-revert")).toBeNull();
  });

  it("shows how full each list is on its tab", async () => {
    await open("library", "ir");
    const irs = store.tree!.get("root\\ir_list")!.value as string[];
    expect(screen.getByTestId("mm-kind-ir").textContent).toContain(`${irs.filter(Boolean).length}/${irs.length}`);
    expect(screen.getByTestId("mm-kind-amp").textContent).toMatch(/Amp captures \d+\/\d+/);
  });

  describe("dragging a library file onto a slot", () => {
    const names = (l: string) => store.tree!.get(l)!.value as string[];
    it("sends an IR dropped on an empty slot, into that very slot", async () => {
      store.setEditing(true);
      await t3k.download(3, 31);
      await open("library", "ir");
      const file = screen.getByTestId("mm-file");
      expect(file.getAttribute("draggable")).toBe("true");
      const empties = names("root\\ir_list").flatMap((n, i) => (n ? [] : [i]));
      const target = empties[3];
      await fireEvent.dragStart(file, dt());
      const slot = rowsOf().getAllByTestId("mm-pedal-empty")[3];
      await fireEvent.dragOver(slot, dt());
      expect(slot.className).toContain("dropok");
      await fireEvent.drop(slot, dt());
      await waitFor(() => expect(names("root\\ir_list")[target]).toBe("4x12 Greenback SM57 close"));
      expect(models.dragId).toBeNull();
    });

    it("sends a model dropped on an empty slot of the drive list", async () => {
      store.setEditing(true);
      await t3k.download(1, 11);
      await open("library", "drive");
      await fireEvent.dragStart(screen.getByTestId("mm-file"), dt());
      const free = names("root\\nam_drive").findIndex((n) => !n);
      await fireEvent.drop(rowsOf().getAllByTestId("mm-pedal-empty")[0], dt());
      await waitFor(() => expect(names("root\\nam_drive")[free]).toBe("Plexi Crunch Standard"));
    });

    it("does not drop on a slot that is taken, and says so", async () => {
      store.setEditing(true);
      await t3k.download(3, 31);
      await open("library", "ir");
      const before = [...names("root\\ir_list")];
      const used = rowsOf().getAllByTestId("mm-pedal-row")[0];
      await fireEvent.dragStart(screen.getByTestId("mm-file"), dt());
      await fireEvent.dragOver(used, dt());
      expect(used.className).not.toContain("dropok"); // not a drop target
      models.dropOnSlot("root\\ir_list", before.findIndex(Boolean));
      expect(models.error).toMatch(/not empty/);
      expect(names("root\\ir_list")).toEqual(before);
    });

    it("refuses an IR dropped on a model list", () => {
      models.items = [{ id: "irs/a.wav", kind: "irs", folder: "", file: "a.wav", bytes: 1, meta: null } as never];
      models.dragId = "irs/a.wav";
      models.dropOnSlot("root\\nam_amp", 40);
      expect(models.error).toMatch(/does not go in this list/);
    });

    it("keeps the form open instead of sending when the file is already on the pedal", async () => {
      store.setEditing(true);
      await t3k.download(3, 31);
      await open("library", "ir");
      await fireEvent.click(screen.getByTestId("mm-send"));
      await fireEvent.click(screen.getByTestId("mm-send-go"));
      await waitFor(() => expect(screen.queryByTestId("mm-sendform")).toBeNull());
      const count = names("root\\ir_list").filter(Boolean).length;
      await fireEvent.dragStart(screen.getByTestId("mm-file"), dt());
      await fireEvent.drop(rowsOf().getAllByTestId("mm-pedal-empty")[0], dt());
      await screen.findByTestId("mm-sendform");
      expect(names("root\\ir_list").filter(Boolean)).toHaveLength(count);
    });
  });
});

describe("entry points and closing", () => {
  it("is a tab of the Library, not part of Settings", async () => {
    render(App);
    store.openSettings();
    store.settingsSection = 5;
    expect(screen.queryByTestId("open-models")).toBeNull();
    expect(screen.queryByTestId("nav-models")).toBeNull();
    store.closeSettings();
    librarySheet.show("library");
    await fireEvent.click(await screen.findByTestId("ls-tab-models"));
    expect(await screen.findByTestId("models-sheet")).toBeTruthy();
    expect(models.open).toBe(true);
  });

  it("opens from the model picker", async () => {
    render(ModelRow, { node: store.tree!.get("root\\app\\amp\\model")! });
    await fireEvent.click(screen.getByTestId("model-row"));
    await fireEvent.click(screen.getByTestId("model-browse"));
    expect(screen.queryByRole("dialog", { name: /list/ })).toBeNull(); // the picker closed
    await waitFor(() => expect(models.open).toBe(true));
    expect(models.tab).toBe("tone3000");
  });

  it("closes with the button, the backdrop and Escape (Escape backs out of a tone first)", async () => {
    await open();
    await fireEvent.click(screen.getByTestId("ls-close"));
    expect(screen.queryByTestId("models-sheet")).toBeNull();

    await models.show();
    await fireEvent.click(screen.getByTestId("library-scrim"));
    expect(screen.queryByTestId("models-sheet")).toBeNull();

    await models.show();
    await fireEvent.click(screen.getByTestId("mm-continue"));
    await fireEvent.click((await screen.findAllByTestId("mm-tone"))[0]);
    await screen.findByTestId("mm-detail");
    await fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByTestId("mm-detail")).toBeNull();
    expect(screen.getByTestId("models-sheet")).toBeTruthy();
    await fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByTestId("models-sheet")).toBeNull();
  });
});
