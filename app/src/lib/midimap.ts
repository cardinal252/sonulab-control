// What the pedal listens to over MIDI, read from its tree: control changes (CC) that switch blocks or set
// the volume, program changes (PC) per preset, and the clock that sets the tempo. Read-only: the writes are
// not confirmed on a real pedal, and `root\_ccN` / `root\cpst` are outside what the hardware gate allows.
import { blockName } from "./blocks";
import { footswitchCount, presetLabel, type Node, type Tree } from "./model";

export interface CcRow { cc: number; target: string; path: string }
export interface PcRow { preset: string; program: number }
export interface MidiMap { channel: string | null; cc: CcRow[]; pc: PcRow[]; clock: string | null }

const APP = "root\\app\\";
const titleCase = (s: string) => s.charAt(0).toUpperCase() + s.slice(1).replace(/_/g, " ");

/** "Overdrive on/off", "Output volume", "Next preset": a person's name for a MIDI target path. */
export function midiTargetName(t: Tree, path: string): string {
  if (path === "root\\pst_up") return "Next preset";
  if (path === "root\\pst_down") return "Previous preset";
  if (path === "root\\settings\\tuner\\on_off") return "Tuner on/off";
  if (path === "root\\app\\output\\vol") return "Global volume";
  if (path.startsWith(APP)) {
    const parts = path.slice(APP.length).split("\\");
    const leaf = parts[parts.length - 1];
    const blockPath = APP + parts[0];
    const owner = parts.length > 2 ? t.get(APP + parts.slice(0, -1).join("\\"))?.desc ?? titleCase(parts[parts.length - 2]) : blockName(t, blockPath);
    const what = leaf === "on_off" ? "on/off" : t.get(path)?.desc ?? titleCase(leaf);
    return `${owner} ${what}`;
  }
  return t.get(path)?.desc ?? path;
}

/** Slot index to the pedal's preset name: 3 per bank, A, B, C. */
export const presetSlotName = (i: number, per: 1 | 3 = 3) => presetLabel(i, per);

export function midiMap(t: Tree): MidiMap {
  const ctrls = [...t.nodes.values()].filter((n: Node) => n.type === "ctrl");
  const cc: CcRow[] = ctrls
    .filter((n) => n.meta.src === "midicc" && typeof n.meta.ref === "string")
    .map((n) => ({ cc: Number(n.value), target: midiTargetName(t, String(n.meta.ref)), path: n.path }))
    .filter((r) => Number.isFinite(r.cc))
    .sort((a, b) => a.cc - b.cc);
  const pcNode = ctrls.find((n) => n.meta.src === "midipc");
  const pc: PcRow[] = Array.isArray(pcNode?.value)
    ? (pcNode!.value as number[]).map((program, i) => ({ preset: presetSlotName(i, footswitchCount(t)), program })).filter((r, i) => i === 0 || r.program !== 0)
    : [];
  const clk = ctrls.find((n) => n.meta.src === "midick");
  return {
    channel: t.get("root\\settings\\misc\\midi_a")?.value?.toString() ?? null,
    cc, pc,
    clock: clk && typeof clk.meta.ref === "string" ? midiTargetName(t, String(clk.meta.ref)) : null,
  };
}
