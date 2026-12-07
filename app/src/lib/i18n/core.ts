// Pure helpers behind `t()`; no state, so they test without a DOM.
import type { Messages } from "./en";

export type Params = Record<string, string | number>;
export type Locale = "en" | "de" | "nl" | "it" | "fr" | "es" | "cs" | "pseudo";
export const LOCALES: Locale[] = ["en", "de", "nl", "it", "fr", "es", "cs", "pseudo"];
/** The BCP 47 tag used for `<html lang>` and `Intl` (the pseudo-locale formats as English). */
export const TAG: Record<Locale, string> = { en: "en", de: "de", nl: "nl", it: "it", fr: "fr", es: "es", cs: "cs", pseudo: "en" };

/** Replace `{name}` with params[name]; a placeholder with no parameter is left as written so the gap is visible. */
export function format(template: string, params?: Params): string {
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (m, k: string) => (k in params ? String(params[k]) : m));
}

/** The plural form of `key`: `key.<category>` for the count's CLDR category, else `key.other`, else `key`. */
export function pluralText(dict: Partial<Messages>, fallback: Messages, key: string, count: number, tag: string): string {
  const d = dict as Record<string, string>, f = fallback as Record<string, string>;
  const cat = new Intl.PluralRules(tag).select(count);
  return d[`${key}.${cat}`] ?? d[`${key}.other`] ?? f[`${key}.${cat}`] ?? f[`${key}.other`] ?? key;
}

/** Pick the best supported locale from browser language tags ("de-AT" -> de); English if none match. */
export function detect(languages: readonly string[]): Locale {
  for (const l of languages) {
    const base = l.toLowerCase().split("-")[0];
    if (base === "de" || base === "nl" || base === "it" || base === "fr" || base === "es" || base === "cs" || base === "en") return base;
  }
  return "en";
}

/**
 * A pseudo-translation for spotting hard-coded text and layout trouble: accented letters, about 35 % longer,
 * in brackets. Placeholders like `{name}` are left alone.
 */
export function pseudo(text: string): string {
  const map: Record<string, string> = { a: "á", e: "é", i: "í", o: "ö", u: "ü", A: "Å", E: "É", I: "Î", O: "Ø", U: "Û", c: "ç", n: "ñ", y: "ý" };
  let out = "";
  let depth = 0;
  for (const ch of text) {
    if (ch === "{") depth++;
    out += depth > 0 ? ch : map[ch] ?? ch;
    if (ch === "}" && depth > 0) depth--;
  }
  const pad = "·".repeat(Math.ceil(text.replace(/\{\w+\}/g, "").length * 0.35));
  return `[${out}${pad}]`;
}
