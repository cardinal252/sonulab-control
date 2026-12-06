// What the Settings view shows, as data: sections of groups of tree paths. Device-wide settings
// (root\settings, global Master volume/tempo) live here; preset-scoped output items (root\app\output\pst)
// never do.
import { isReadOnlyNode, type Node, type Tree } from "./model";

export type Kind = "rows" | "actions" | "danger";
export interface SettingsGroup { title: string; kind: Kind; nodes: Node[]; note?: string }
export interface SettingsSection { id: string; label: string; groups: SettingsGroup[] }

export const SECTION_LABELS = ["Input and output", "Controllers", "MIDI", "Tuner", "Chain", "Device", "Theme", "About"] as const;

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
      { title: "Output", kind: "rows", nodes: kids(t, S + "misc", ["headp", "lift", "encoder"]) },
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
