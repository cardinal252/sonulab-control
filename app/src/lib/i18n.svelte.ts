// Language support. `t(key, params)` returns the text in the current language and is reactive (it reads
// `i18n.locale`), so calling it in a template or `$derived` re-renders when the language changes. English is
// the fallback for any key a language lacks. See docs/i18n.md.
import { en, type MessageKey, type Messages } from "./i18n/en";
import { de } from "./i18n/de";
import { nl } from "./i18n/nl";
import { it } from "./i18n/it";
import { fr } from "./i18n/fr";
import { es } from "./i18n/es";
import { cs } from "./i18n/cs";
import { LOCALES, TAG, detect, format, pluralText, pseudo, type Locale, type Params } from "./i18n/core";
import { getPref, setPref } from "./prefs";

export type { Locale, MessageKey, Params };
export { LOCALES };
const DICTS: Record<Exclude<Locale, "pseudo">, Messages> = { en, de, nl, it, fr, es, cs };

/** What the picker stores: a language, or "auto" to follow the browser or system. */
export type LocaleChoice = Locale | "auto";
const KEY = "stomp.locale";

export const loadLocaleChoice = (): LocaleChoice => {
  const v = getPref(KEY);
  return LOCALES.includes(v as Locale) ? (v as Locale) : "auto";
};
const systemLocale = (): Locale => detect(typeof navigator === "undefined" ? [] : navigator.languages?.length ? navigator.languages : [navigator.language ?? "en"]);
const resolve = (c: LocaleChoice): Locale => (c === "auto" ? systemLocale() : c);

class I18n {
  choice = $state<LocaleChoice>("auto");
  locale = $state<Locale>("en");

  /** Read the saved choice and apply it; call once before the first render. */
  init() { this.apply(loadLocaleChoice()); }
  set(choice: LocaleChoice) {
    setPref(KEY, choice);
    this.apply(choice);
  }
  private apply(choice: LocaleChoice) {
    this.choice = choice;
    this.locale = resolve(choice);
    if (typeof document !== "undefined") document.documentElement.lang = TAG[this.locale];
  }
}
export const i18n = new I18n();

/** The text for `key` in the current language, with `{name}` filled from `params`. */
export function t(key: MessageKey, params?: Params): string {
  const loc = i18n.locale;
  if (loc === "pseudo") return format(pseudo(en[key]), params);
  return format(DICTS[loc][key] ?? en[key], params);
}

/** A counted text: uses `key.one`, `key.other`... by the language's plural rules; `{count}` is filled in. */
export function tn(key: string, count: number, params?: Params): string {
  const loc = i18n.locale;
  const tag = TAG[loc];
  const raw = pluralText(loc === "pseudo" ? en : DICTS[loc], en, key, count, tag);
  return format(loc === "pseudo" ? pseudo(raw) : raw, { count: fmtNumber(count), ...params });
}

/** A number in the current language's style (decimal comma in German, Dutch, Italian and Czech). */
export function fmtNumber(n: number, opts?: Intl.NumberFormatOptions): string {
  return new Intl.NumberFormat(TAG[i18n.locale], opts).format(n);
}

/** A language's own name for the picker ("Deutsch"), never translated. */
export const nativeName = (l: Locale): string => (l === "pseudo" ? en["lang.pseudo"] : DICTS[l]["lang.name"]);
