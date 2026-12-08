// Small per-viewer preferences kept in localStorage. Every access is guarded: storage can
// be missing or blocked, and the UI must work without it.
export type ControlStyle = "sliders" | "dials" | "faceplates";

function get(key: string): string | null {
  try { return localStorage.getItem(key); } catch { return null; }
}
function set(key: string, value: string): boolean {
  try { localStorage.setItem(key, value); return true; } catch { return false; }
}
/** Raw access for the library and setlists (`set` says whether the browser accepted the value: storage can be full). */
export const getPref = get;
export const setPref = set;

export const loadControlStyle = (): ControlStyle => { const v = get("stomp.controlStyle"); return v === "sliders" || v === "faceplates" ? v : "dials"; };
export const saveControlStyle = (v: ControlStyle) => set("stomp.controlStyle", v);

/** Sidebar visibility is remembered per device (by its name). Defaults to shown. */
export const loadSidebar = (device: string): boolean => get(`stomp.sidebar.${device}`) !== "hidden";
export const saveSidebar = (device: string, open: boolean) => set(`stomp.sidebar.${device}`, open ? "shown" : "hidden");

/** The preset summary under the preset list can be dismissed; the choice is remembered. Defaults to shown. */
export const loadSummaryShown = (): boolean => get("stomp.presetSummary") !== "hidden";
export const saveSummaryShown = (on: boolean) => set("stomp.presetSummary", on ? "shown" : "hidden");

/** Live mode: tapping a chain block switches it on or off. Off unless the user turns it on. */
export const loadLiveBlockToggle = (): boolean => get("stomp.liveBlockToggle") === "on";
export const saveLiveBlockToggle = (on: boolean) => set("stomp.liveBlockToggle", on ? "on" : "off");

export type TunerStyle = "needle" | "strobe";
export const loadTunerStyle = (): TunerStyle => (get("stomp.tunerStyle") === "strobe" ? "strobe" : "needle");
export const saveTunerStyle = (v: TunerStyle) => set("stomp.tunerStyle", v);

export type Theme = "dark" | "light" | "system";
export const THEMES: Theme[] = ["dark", "light", "system"];
export const DEFAULT_ACCENT = "#0A84FF";
export const ACCENTS: { hex: string; label: string }[] = [
  { hex: "#0A84FF", label: "Blue" }, { hex: "#30D158", label: "Green" }, { hex: "#FF9F0A", label: "Orange" },
  { hex: "#BF5AF2", label: "Purple" }, { hex: "#FF375F", label: "Pink" }, { hex: "#40C8E0", label: "Teal" },
];

export const loadTheme = (): Theme => { const v = get("stomp.theme"); return THEMES.includes(v as Theme) ? (v as Theme) : "dark"; };
export const saveTheme = (v: Theme) => set("stomp.theme", v);

const parseHex = (hex: string): [number, number, number] | null => {
  const m = /^#([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};
const toHex = (c: number[]) => "#" + c.map((x) => Math.round(x).toString(16).padStart(2, "0")).join("").toUpperCase();
const lum = (c: number[]) => {
  const f = (v: number) => { const x = v / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]);
};
/** WCAG contrast ratio of white text on this colour (1 to 21); 0 if not a #RRGGBB colour. */
export function contrastWithWhite(hex: string): number {
  const c = parseHex(hex);
  return c ? 1.05 / (lum(c) + 0.05) : 0;
}
/**
 * A colour white text stays legible on (at least 3:1): too-light colours are darkened until they pass.
 * Anything that is not a #RRGGBB colour, or cannot be made to pass, gives the default accent.
 */
export function legibleAccent(hex: string): string {
  const parsed = parseHex(hex);
  if (!parsed) return DEFAULT_ACCENT;
  let c: number[] = parsed;
  for (let i = 0; i < 40 && contrastWithWhite(toHex(c)) < 3; i++) c = c.map((x) => x * 0.94);
  const out = toHex(c);
  return contrastWithWhite(out) >= 3 ? out : DEFAULT_ACCENT;
}
const isPreset = (hex: string) => ACCENTS.some((a) => a.hex.toLowerCase() === hex.toLowerCase());
/** The design's own swatches are used as they are; only a custom colour is checked for legibility. */
export const checkedAccent = (hex: string) => (isPreset(hex) ? ACCENTS.find((a) => a.hex.toLowerCase() === hex.toLowerCase())!.hex : legibleAccent(hex));
export const loadAccent = (): string => { const v = get("stomp.accent"); return v ? checkedAccent(v) : DEFAULT_ACCENT; };
export const saveAccent = (v: string) => set("stomp.accent", v);

/** Put the theme and accent on the page. Called before the first paint (see index.html and main.ts). */
export function applyAppearance(theme: Theme, accent: string) {
  const root = document.documentElement;
  root.dataset.theme = theme;
  root.style.setProperty("--color-accent", accent);
}

/** Diagnostics: an in-memory log of the connection and the pedal's replies, kept only while this is on. Off by default. */
export const loadDiagnostics = (): boolean => get("stomp.diagnostics") === "on";
export const saveDiagnostics = (v: boolean) => set("stomp.diagnostics", v ? "on" : "off");

/** Development features: unconfirmed or unfinished things stay hidden unless this is on. */
export const loadDevMode = (): boolean => get("stomp.dev") === "on";
export const saveDevMode = (v: boolean) => set("stomp.dev", v ? "on" : "off");

/** Chain view: the tile grid, or the faceplates in a sideways-scrolling strip. */
export type ChainView = "grid" | "faces";
export const loadChainView = (): ChainView => (get("stomp.chainview") === "faces" ? "faces" : "grid");
export const saveChainView = (v: ChainView) => set("stomp.chainview", v);

/** MIDI bridge: the rules and the input ports switched off are remembered on this computer (never sent to the pedal). Every other port is listened on. */
/** What a rule listens for. A missing kind means a control change (what every rule was before this existed). */
export const BRIDGE_KINDS = ["cc", "cc14", "note", "pitchbend", "pressure"] as const;
export type BridgeKind = (typeof BRIDGE_KINDS)[number];
export const isBridgeKind = (v: unknown): v is BridgeKind => (BRIDGE_KINDS as readonly unknown[]).includes(v);
export interface BridgeRule { channel: number | null; cc: number; kind?: BridgeKind; target: string; min: number; max: number }
export interface BridgePrefs { off: string[]; rules: BridgeRule[] }
export const loadBridge = (): BridgePrefs => {
  try {
    const v = JSON.parse(get("stomp.bridge") ?? "null");
    const rules = Array.isArray(v?.rules) ? v.rules.filter((r: BridgeRule) => Number.isInteger(r?.cc) && typeof r?.target === "string" && Number.isFinite(r?.min) && Number.isFinite(r?.max)).map((r: BridgeRule) => (isBridgeKind(r.kind) ? r : { ...r, kind: undefined })) : [];
    const off = Array.isArray(v?.off) ? v.off.filter((n: unknown) => typeof n === "string") : [];
    return { off, rules };
  } catch { return { off: [], rules: [] }; }
};
export const saveBridge = (v: BridgePrefs) => set("stomp.bridge", JSON.stringify(v));

/** Look for a new version when the desktop app starts (default on). Nothing is downloaded without asking. */
export const loadAutoUpdate = (): boolean => get("stomp.autoUpdate") !== "off";
export const saveAutoUpdate = (v: boolean) => set("stomp.autoUpdate", v ? "on" : "off");
