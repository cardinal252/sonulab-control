// The Models and IRs manager: sign-in splash, TONE3000 lists and detail, downloads into the library,
// deleting, the read-only pedal tab, and its entry points. Runs against the in-memory browser demo.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/svelte";
import fx from "../public/tree.json";
import App from "./App.svelte";
import ModelRow from "./components/ModelRow.svelte";
import { models } from "./lib/models.svelte";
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

const open = async (tab: "tone3000" | "library" | "pedal" = "tone3000") => {
  render(App);
  await models.show(tab);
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
    await fireEvent.click(screen.getByTestId("mm-tab-library"));
    const file = await screen.findByTestId("mm-file");
    expect(file.textContent).toMatch(/Tube Screamer – Drive 5/);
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
    expect(screen.getByTestId("mm-detail").textContent).toMatch(/only uses NAM models and IRs/);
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
    await open("library");
    expect(within(screen.getByTestId("mm-files-models")).getAllByTestId("mm-file")).toHaveLength(1);
    expect(within(screen.getByTestId("mm-files-irs")).getAllByTestId("mm-file")).toHaveLength(1);

    const row = within(screen.getByTestId("mm-files-models")).getByTestId("mm-file");
    await fireEvent.click(within(row).getByTestId("mm-delete"));
    await fireEvent.click(within(row).getByTestId("mm-delete-no"));
    expect(within(screen.getByTestId("mm-files-models")).getAllByTestId("mm-file")).toHaveLength(1);

    await fireEvent.click(within(row).getByTestId("mm-delete"));
    await fireEvent.click(within(row).getByTestId("mm-delete-yes"));
    await waitFor(() => expect(within(screen.getByTestId("mm-files-models")).queryAllByTestId("mm-file")).toHaveLength(0));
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
    await fireEvent.click(screen.getByTestId("mm-tab-pedal"));
    expect(screen.getAllByTestId("mm-slots")[2].textContent).toContain(`${before + 1} of`);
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

  it("has no Send button on a model file", async () => {
    store.setEditing(true);
    await t3k.download(1, 11);
    await open("library");
    expect(screen.queryByTestId("mm-send")).toBeNull();
  });
});

describe("on the pedal", () => {
  it("shows the pedal's amp, drive and IR lists read-only, with how many slots are used", async () => {
    await open("pedal");
    const counts = screen.getAllByTestId("mm-slots").map((e) => e.textContent);
    expect(counts).toHaveLength(3);
    const amps = store.tree!.get("root\\nam_amp")!.value as string[];
    expect(counts[0]).toBe(`${amps.filter(Boolean).length} of ${amps.length} slots used`);
    expect(screen.getByTestId("mm-pedal-note").textContent).toMatch(/read only/);
    const bars = screen.getAllByTestId("mm-cap");
    expect(bars).toHaveLength(3);
    expect(bars[0].getAttribute("aria-valuenow")).toBe(String(amps.filter(Boolean).length));
    expect(bars[0].getAttribute("aria-valuemax")).toBe(String(amps.length));
  });

  it("says how much room the pedal has next to the files you could send", async () => {
    await open("library");
    const irs = store.tree!.get("root\\ir_list")!.value as string[];
    expect(screen.getByTestId("mm-room-irs").textContent).toBe(`On the pedal: ${irs.filter(Boolean).length} of ${irs.length} slots used`); // no second "IRs:" under the IRs heading
    expect(screen.getByTestId("mm-room-models").textContent).toMatch(/Amp models.*slots used.*Drive models.*slots used/);
  });
});

describe("entry points and closing", () => {
  it("opens from Settings > Device", async () => {
    render(App);
    store.openSettings();
    store.settingsSection = 5;
    await fireEvent.click(await screen.findByTestId("open-models"));
    expect(await screen.findByTestId("models-sheet")).toBeTruthy();
    expect(screen.getByTestId("mm-tab-library").getAttribute("aria-selected")).toBe("true");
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
    await fireEvent.click(screen.getByTestId("mm-close"));
    expect(screen.queryByTestId("models-sheet")).toBeNull();

    await models.show();
    await fireEvent.click(screen.getByTestId("models-scrim"));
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
