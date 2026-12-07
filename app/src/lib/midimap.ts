// What the pedal listens to over MIDI, read from its tree: control changes (CC) that switch blocks or set
// the volume, program changes (PC) per preset, and the clock that sets the tempo. Read-only: the writes are
// not confirmed on a real pedal, and `root\_ccN` / `root\cpst` are outside what the hardware gate allows.
import { blockName } from "./blocks";
import { t as tr } from "./i18n.svelte";
import { footswitchCount, isEditable, presetLabel, type Node, type Tree } from "./model";

export interface CcRow { cc: number; target: string; path: string }
export interface PcRow { preset: string; program: number }
export interface ControllerLinkRow { slot: number; path: string; target: string; min: number; max: number }
/** `source` is "" when the pedal reports something that is not one of the two sources; `cc` is null when it is not 32-127. */
export interface Controller { path: string; label: string; source: string; cc: number | null; links: ControllerLinkRow[] }
export interface MidiMap { channel: string | null; cc: CcRow[]; controllers: Controller[]; pc: PcRow[]; clock: string | null }

const APP = "root\\app\\";
const titleCase = (s: string) => s.charAt(0).toUpperCase() + s.slice(1).replace(/_/g, " ");

/** The block's name, with " 2" for a second instance that would otherwise read the same (EQ and EQ 2, Delay and Delay 2). */
function blockLabel(t: Tree, blockPath: string): string {
  const name = blockName(t, blockPath);
  const m = /^(.*\\[^\\]*\D)2$/.exec(blockPath);
  return m && t.get(m[1]) && blockName(t, m[1]) === name ? `${name} 2` : name;
}

/** "Overdrive on/off", "Output volume", "Next preset": a person's name for a MIDI target path. */
export function midiTargetName(t: Tree, path: string): string {
  if (path === "root\\pst_up") return tr("prefs.target.nextPreset");
  if (path === "root\\pst_down") return tr("prefs.target.prevPreset");
  if (path === "root\\settings\\tuner\\on_off") return tr("prefs.target.tuner");
  if (path === "root\\app\\output\\vol") return tr("prefs.target.volume");
  const band = /^root\\app\\([^\\]+)\\eq_nbands\\band_\d+$/.exec(path);
  if (band && t.get(path)) return tr("prefs.target.band", { block: blockLabel(t, APP + band[1]), name: t.get(path)!.desc });
  if (path.startsWith(APP)) {
    const parts = path.slice(APP.length).split("\\");
    const leaf = parts[parts.length - 1];
    const blockPath = APP + parts[0];
    const owner = parts.length > 2 ? t.get(APP + parts.slice(0, -1).join("\\"))?.desc ?? titleCase(parts[parts.length - 2]) : blockLabel(t, blockPath);
    const what = leaf === "on_off" ? tr("prefs.target.onOff") : t.get(path)?.desc ?? titleCase(leaf);
    return tr("prefs.target.owner", { owner, what });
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
    cc, pc, controllers: controllers(t).filter((c) => c.source === "MIDI CC" && c.links.length),
    clock: clk && typeof clk.meta.ref === "string" ? midiTargetName(t, String(clk.meta.ref)) : null,
  };
}

const num = (t: Tree, path: string, d: number) => { const v = Number(t.get(path)?.value); return Number.isFinite(v) && t.get(path) ? v : d; };

/**
 * The pedal's six controllers (3 global, 3 per preset). One with source "MIDI CC" listens to one CC number (32-127) and
 * drives up to three parameters over a percentage range each; "links" lists the ones that point somewhere.
 */
export function controllers(t: Tree): Controller[] {
  const out: Controller[] = [];
  for (const n of t.nodes.values()) {
    if (!/\\ctl\d+$/.test(n.path) || !t.get(`${n.path}\\src`) || !t.get(`${n.path}\\opt1_address`)) continue;
    const links: ControllerLinkRow[] = [];
    for (let slot = 1; slot <= 3; slot++) {
      const target = t.get(`${n.path}\\lnk${slot}\\lnk`)?.value;
      if (typeof target !== "string" || !t.get(target)) continue; // empty, or leftover bytes the pedal reports for an unused link
      links.push({ slot, path: target, target: midiTargetName(t, target), min: num(t, `${n.path}\\lnk${slot}\\min`, 0), max: num(t, `${n.path}\\lnk${slot}\\max`, 100) });
    }
    const global = n.path.startsWith("root\\settings\\");
    out.push({
      path: n.path,
      label: global ? n.desc : tr("prefs.target.presetController", { name: n.desc.toLowerCase() }),
      source: (t.get(`${n.path}\\src`)?.meta.options as string[] | undefined)?.find((o) => o === t.get(`${n.path}\\src`)?.value) ?? "",
      // The address is a float on the pedal (one capture read 39.600002 for a CC shown as 40): it is a whole number once rounded.
      cc: (() => { const v = Math.round(Number(t.get(`${n.path}\\opt1_address`)?.value)); return v >= 32 && v <= 127 ? v : null; })(),
      links,
    });
  }
  return out.sort((a, b) => Number(b.path.startsWith("root\\settings")) - Number(a.path.startsWith("root\\settings")) || a.path.localeCompare(b.path));
}

/** What a controller link can drive: a float, or an ON/OFF switch (the pedal itself links a gate's on_off). */
export const isLinkable = (n: Node) => n.type === "float" || (n.type === "enum" && Array.isArray(n.meta.options) && n.meta.options.includes("ON") && n.meta.options.includes("OFF"));

export interface ParamTarget { path: string; label: string }

/** Every parameter a controller link can drive: editable floats and ON/OFF switches under `root\\app` (not the controllers themselves), labelled by the map's own names. */
export function linkTargets(t: Tree): ParamTarget[] {
  const out: ParamTarget[] = [];
  for (const n of t.nodes.values()) {
    if (!isLinkable(n) || !n.path.startsWith(APP) || n.path.includes("\\_") || /\\ctl\d+\\/.test(n.path) || !isEditable(n)) continue;
    out.push({ path: n.path, label: midiTargetName(t, n.path) });
  }
  return out.sort((a, b) => a.label.localeCompare(b.label));
}

const TUNER_ON = "root\\settings\\tuner\\on_off";

/** What the live MIDI bridge can drive: everything `linkTargets` offers plus the global tuner switch (only when this pedal has it). */
export function bridgeTargets(t: Tree): ParamTarget[] {
  const out = linkTargets(t);
  const tuner = t.get(TUNER_ON);
  if (tuner && isLinkable(tuner)) out.unshift({ path: TUNER_ON, label: tr("prefs.target.tunerGlobal") });
  return out;
}

/** The controller, if any, already answering to this CC (source MIDI CC). */
export function controllerForCc(t: Tree, cc: number): Controller | undefined {
  return controllers(t).find((c) => c.source === "MIDI CC" && c.cc === cc && c.links.length);
}
