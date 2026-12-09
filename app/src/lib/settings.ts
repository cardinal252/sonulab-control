// What the Settings view shows, as data: sections of groups of tree paths. Device-wide settings
// (root\settings, global Master volume/tempo) live here; preset-scoped output items (root\app\output\pst)
// never do.
import { isReadOnlyNode, type Node, type Tree } from "./model";
import { t as tr, type MessageKey } from "./i18n.svelte";

export type Kind = "rows" | "actions" | "danger";
export interface SettingsGroup { title: string; kind: Kind; nodes: Node[]; note?: string }
export interface SettingsSection { id: string; label: string; groups: SettingsGroup[] }

export const SECTION_LABELS = ["Input and output", "Controllers", "MIDI", "Tuner", "Chain", "Device", "Theme", "About"] as const;

/** The section name for display. The English constants above stay the identifiers; only what is shown is translated. */
export function sectionLabel(label: string): string {
  switch (label) {
    case "Input and output": return tr("prefs.section.io");
    case "Controllers": return tr("prefs.section.controllers");
    case "MIDI": return tr("prefs.section.midi");
    case "Tuner": return tr("prefs.section.tuner");
    case "Chain": return tr("prefs.section.chain");
    case "Device": return tr("prefs.section.device");
    case "Theme": return tr("prefs.section.theme");
    case "About": return tr("prefs.section.about");
    default: return label;
  }
}

/** Headings over the section list, in order; each section sits under one (the order of SECTION_LABELS is unchanged). */
const SECTION_GROUP: Record<(typeof SECTION_LABELS)[number], "sound" | "playing" | "pedal" | "app"> = {
  "Input and output": "sound", Controllers: "playing", MIDI: "playing", Tuner: "playing", Chain: "pedal", Device: "pedal", Theme: "app", About: "app",
};
const GROUP_HEADING = { sound: "prefs.settings.group.sound", playing: "prefs.settings.group.playing", pedal: "prefs.settings.group.pedal", app: "prefs.settings.group.app" } as const;
const SECTION_NOTE: Record<(typeof SECTION_LABELS)[number], MessageKey> = {
  "Input and output": "prefs.settings.note.io", Controllers: "prefs.settings.note.controllers", MIDI: "prefs.settings.note.midi", Tuner: "prefs.settings.note.tuner",
  Chain: "prefs.settings.note.chain", Device: "prefs.settings.note.device", Theme: "prefs.settings.note.theme", About: "prefs.settings.note.about",
};
export interface NavEntry { index: number; label: (typeof SECTION_LABELS)[number]; note: string; heading: string | null }
/** The Settings section list: each section with its one-line description, and the group heading where a new group starts. Chain is listed only with unconfirmed features on. */
export function navEntries(showChain: boolean): NavEntry[] {
  const out: NavEntry[] = [];
  let last: string | null = null;
  SECTION_LABELS.forEach((label, index) => {
    if (label === "Chain" && !showChain) return;
    const g = SECTION_GROUP[label];
    out.push({ index, label, note: tr(SECTION_NOTE[label]), heading: g === last ? null : tr(GROUP_HEADING[g]) });
    last = g;
  });
  return out;
}

/** A group title for display (pedal-supplied titles, such as a controller's name, pass through). */
export function groupTitle(title: string): string {
  switch (title) {
    case "Input": return tr("prefs.group.input");
    case "Output": return tr("prefs.group.output");
    case "Expression pedal calibration": return tr("prefs.group.expression");
    case "MIDI": return tr("prefs.group.midi");
    case "Tuner": return tr("prefs.group.tuner");
    case "Chain": return tr("prefs.group.chain");
    case "Danger zone": return tr("prefs.group.danger");
    default: {
      const g = /^Global Controller (\d+)$/.exec(title);
      return g ? tr("prefs.settings.globalController", { n: g[1] }) : title;
    }
  }
}

/** A group note for display. */
export function groupNote(note: string): string {
  if (note.startsWith("In 1 and In 2")) return tr("prefs.note.input");
  if (note.startsWith("Headphones play")) return tr("prefs.note.output");
  if (note.startsWith("These ask for confirmation")) return tr("prefs.note.chain");
  return note;
}

const LABELS: Record<string, string> = {
  gain1: "gain1", gain2: "gain2", _connected1: "conn1", _connected2: "conn2", headp: "headp", lift: "lift", encoder: "encoder",
  src: "src", lrn: "lrn", tev: "toe", hlv: "heel", _clvl: "status", on_off: "tunerOn", ref: "tunerRef", _freq: "tunerFreq", lvl: "tunerLvl",
  c_chain: "clear", d_chain: "default", factory: "factory",
};

/** A pedal-supplied setting label for display; unknown ones pass through. The CC address reads "CC number" while the source is MIDI CC. */
export function settingLabel(n: Node, sibling?: (name: string) => unknown): string {
  const name = n.path.split("\\").pop() ?? "";
  if (name === "opt1_address") return tr(sibling?.("src") === "Ctrl" ? "prefs.set.addr" : "prefs.set.cc");
  const k = LABELS[name];
  return k ? tr(`prefs.set.${k}` as never) : n.desc;
}

/** An option of a pedal-supplied choice for display (the values sent to the pedal are unchanged). */
export function settingOption(n: Node, o: string): string {
  if (!n.path.startsWith("root\\settings\\")) return o;
  const name = n.path.split("\\").pop() ?? "";
  if (name === "encoder") return tr(o === "CW" ? "prefs.set.cw" : "prefs.set.ccw");
  if (name.startsWith("_connected")) return tr(o === "YES" ? "prefs.set.yes" : "prefs.set.no");
  if (name === "headp" && o === "STEREO") return tr("prefs.set.stereo");
  if (name === "headp" && o === "MONO/L") return tr("prefs.set.monoL");
  if (name === "ref") return `${o} Hz`;
  return o;
}

const S = "root\\settings\\";
const kids = (t: Tree, base: string, names: string[]) => names.map((n) => t.get(base + "\\" + n)).filter((n): n is Node => !!n);

export function settingsSections(t: Tree): SettingsSection[] {
  const at = (...p: string[]) => p.map((x) => t.get(x)).filter((n): n is Node => !!n);
  const ctl = (n: number) => {
    const base = `${S}misc\\ctl${n}`;
    return { title: t.get(base)?.desc ?? `Global Controller ${n - 2}`, kind: "rows" as Kind, nodes: kids(t, base, ["src", "lrn", "opt1_address"]) };
  };
  const all: SettingsSection[] = [
    { id: "io", label: "Input and output", groups: [
      { title: "Input", kind: "rows", nodes: kids(t, S + "input", ["gain1", "gain2", "_connected1", "_connected2"]),
        note: "In 1 and In 2 are the two channels of one stereo input. The pedal detects which jacks have a cable; with only one plugged in, it feeds that signal to both channels, so a mono guitar works as it is." },
      { title: "Output", kind: "rows", nodes: kids(t, S + "misc", ["headp", "lift", "encoder"]),
        note: "Headphones play either in stereo, or Mono / L. The setting is stored on the pedal. The pedal has no separate headphone level, so the headphones follow the main Volume. To test: play through a connected input, then change Volume and check the headphones follow." },
    ] },
    { id: "ctl", label: "Controllers", groups: [
      ctl(3), ctl(4), ctl(5),
      { title: "Expression pedal calibration", kind: "rows", nodes: kids(t, S + "ctrl", ["tev", "hlv", "_clvl"]) },
    ] },
    { id: "midi", label: "MIDI", groups: [{ title: "MIDI", kind: "rows", nodes: kids(t, S + "misc", ["midi_a"]) }] },
    { id: "tuner", label: "Tuner", groups: [{ title: "Tuner", kind: "rows", nodes: [...kids(t, S + "tuner", ["on_off"]), ...kids(t, S + "tuner\\tuner", ["ref", "_freq", "lvl"])] }] },
    { id: "chain", label: "Chain", groups: [
      { title: "Chain", kind: "actions", nodes: at("root\\app\\output\\c_chain", "root\\app\\output\\d_chain"),
        note: "These ask for confirmation first. Clearing the chain doesn't touch saved presets until you save." },
      { title: "Danger zone", kind: "danger", nodes: kids(t, S + "misc", ["factory"]) },
    ] },
    { id: "device", label: "Device", groups: [] },
    { id: "app", label: "Theme", groups: [] },
    { id: "about", label: "About", groups: [] },
  ];
  return all.map((s) => ({ ...s, groups: s.groups.filter((g) => g.nodes.length) }));
}

/** Read-only status rows are the device's `_`-prefixed nodes. */
export const isStatus = (n: Node) => isReadOnlyNode(n);

/** Show only the tail of a device id; the full id (and the licence key) is never displayed or logged. */
export function maskId(id: unknown): string {
  const s = String(id ?? "");
  if (!s) return "–";
  return `•••• ${s.slice(-4)}`;
}
