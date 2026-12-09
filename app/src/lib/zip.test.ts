import { describe, expect, it } from "vitest";
import { makeZip } from "./testzip";
import { entryName, readZip, ZIP_MAX_ENTRIES } from "./zip";

const text = (s: string) => new TextEncoder().encode(s);
const any = () => true;

describe("readZip", () => {
  it("reads stored and deflated entries by their file name, whatever folder they are in", async () => {
    const z = await makeZip([{ name: "a/b/one.json", data: text('{"x":1}') }, { name: "two.json", data: text("y".repeat(5000)), deflate: true }]);
    const r = await readZip(z, any);
    expect(r.entries.map((e) => e.name)).toEqual(["one.json", "two.json"]);
    expect(new TextDecoder().decode(r.entries[0].data)).toBe('{"x":1}');
    expect(r.entries[1].data.length).toBe(5000);
  });

  it("uses only the last path component, so a path that climbs out of a folder cannot name a place", async () => {
    const r = await readZip(await makeZip([{ name: "../../etc/evil.json", data: text("{}") }, { name: "C:\\x\\y\\z.json", data: text("{}") }]), any);
    expect(r.entries.map((e) => e.name)).toEqual(["evil.json", "z.json"]);
  });

  it("ignores folders, macOS debris and hidden ._ files, and applies the filter before reading", async () => {
    const z = await makeZip([{ name: "dir/", data: new Uint8Array() }, { name: "__MACOSX/a.json", data: text("{}") }, { name: "._b.json", data: text("{}") }, { name: "c.txt", data: text("x") }, { name: "d.json", data: text("{}") }]);
    expect((await readZip(z, (n) => n.endsWith(".json"))).entries.map((e) => e.name)).toEqual(["d.json"]);
  });

  it("lists an encrypted entry as skipped and still reads the others", async () => {
    const r = await readZip(await makeZip([{ name: "locked.json", data: text("{}"), flags: 1 }, { name: "ok.json", data: text("{}") }]), any);
    expect(r.skipped).toEqual(["locked.json"]);
    expect(r.entries.map((e) => e.name)).toEqual(["ok.json"]);
  });

  it("refuses what is not a zip and an archive claiming too many entries", async () => {
    await expect(readZip(text("not a zip at all, just text"), any)).rejects.toThrow("not a zip");
    const z = await makeZip([{ name: "a.json", data: text("{}") }]);
    const v = new DataView(z.buffer);
    v.setUint16(z.length - 12, ZIP_MAX_ENTRIES + 1, true); // the entry count in the end record
    await expect(readZip(z, any)).rejects.toThrow("too many");
  });
});

describe("entryName", () => {
  it("keeps the last component and drops debris", () => {
    expect(entryName("a/b/c.json")).toBe("c.json");
    expect(entryName("a\\b\\c.json")).toBe("c.json");
    expect(entryName("__MACOSX/x/c.json")).toBe("");
    expect(entryName("._c.json")).toBe("");
    expect(entryName("folder/")).toBe("");
  });
});
