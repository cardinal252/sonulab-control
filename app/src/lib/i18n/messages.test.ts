import { describe, expect, it } from "vitest";
import { en } from "./en";
import { de } from "./de";
import { nl } from "./nl";
import { it as itLang } from "./it";
import { fr } from "./fr";
import { es } from "./es";
import { cs } from "./cs";
import { detect, format, pluralText, pseudo } from "./core";

const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
const LANGS = { de, nl, it: itLang, fr, es, cs } as const;

describe("message dictionaries", () => {
  for (const [name, dict] of Object.entries(LANGS)) {
    it(`${name} has exactly the English keys`, () => {
      const own = Object.keys(dict).filter((k) => !(name === "cs" && k.endsWith(".few")));
      expect(own.sort()).toEqual(Object.keys(en).sort());
    });
    it(`${name} keeps every {placeholder} of the English text`, () => {
      for (const k of Object.keys(en) as (keyof typeof en)[]) expect([k, placeholders(dict[k])]).toEqual([k, placeholders(en[k])]);
    });
    it(`${name} has no empty text`, () => {
      for (const v of Object.values(dict)) expect(v.trim()).not.toBe("");
    });
  }
  it("cs has a .few form for every .one plural, with the same placeholders", () => {
    const d = cs as Record<string, string>;
    for (const k of Object.keys(en).filter((k) => k.endsWith(".one"))) {
      const few = k.replace(/\.one$/, ".few");
      expect(d[few], few).toBeTruthy();
      expect([few, placeholders(d[few])]).toEqual([few, placeholders(d[k])]);
    }
  });
  it("every key used as t(\"…\") in the source exists in English", () => {
    const files = import.meta.glob(["../../**/*.svelte", "../../**/*.ts", "!../../**/*.test.ts"], { query: "?raw", import: "default", eager: true }) as Record<string, string>;
    const used = new Set<string>();
    for (const text of Object.values(files)) for (const m of text.matchAll(/\bt\(\s*"([a-zA-Z.]+)"/g)) used.add(m[1]);
    expect(used.size).toBeGreaterThan(50);
    for (const k of used) expect(Object.keys(en), k).toContain(k);
  });
});

describe("helpers", () => {
  it("format fills placeholders and leaves unknown ones visible", () => {
    expect(format("a {x} b {y}", { x: 1 })).toBe("a 1 b {y}");
    expect(format("plain")).toBe("plain");
  });
  it("detect picks the first supported language", () => {
    expect(detect(["de-AT", "en"])).toBe("de");
    expect(detect(["pt-BR", "nl-BE"])).toBe("nl");
    expect(detect(["fr-FR", "nl-BE"])).toBe("fr");
    expect(detect(["fr-CA"])).toBe("fr");
    expect(detect(["es-MX"])).toBe("es");
    expect(detect(["cs-CZ"])).toBe("cs");
    expect(detect(["pt"])).toBe("en");
    expect(detect([])).toBe("en");
  });
  it("pseudo lengthens text and keeps placeholders intact", () => {
    const p = pseudo("Save {name}");
    expect(p.startsWith("[") && p.endsWith("]")).toBe(true);
    expect(p).toContain("{name}");
    expect(p.length).toBeGreaterThan("Save {name}".length);
  });
  it("pluralText follows the language's rules and falls back to .other", () => {
    const fb = { "n.one": "{count} song", "n.other": "{count} songs" } as never;
    expect(pluralText({}, fb, "n", 1, "en")).toBe("{count} song");
    expect(pluralText({}, fb, "n", 2, "en")).toBe("{count} songs");
    expect(pluralText({ "n.other": "x" } as never, fb, "n", 1, "de")).toBe("x");
    expect(pluralText({}, {} as never, "n", 1, "en")).toBe("n");
    const cz = { "n.one": "1", "n.few": "few", "n.other": "other" } as never;
    expect([1, 2, 4, 5, 0].map((n) => pluralText(cz, fb, "n", n, "cs"))).toEqual(["1", "few", "few", "other", "other"]);
  });
});
