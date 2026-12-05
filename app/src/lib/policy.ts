/**
 * Which writes may go to a real pedal (USB/Bluetooth). Mirrors `stomp_core::policy` in Rust, which is
 * the authority; this copy lets the UI explain "simulator only on this connection" instead of failing.
 * Allowed on hardware: block parameters and on/off (`root\app\…`, including the global volume and
 * tempo), preset select, the tuner's power and reference, and chain edits (including parallel
 * links, stored as `p`) and saving the current preset. Everything else is simulator-only until the user
 * opts in per capability.
 */
export type WriteKind = "value" | "chain" | "model" | "presetSelect" | "presetSave" | "presetMove" | "presetStore" | "presetStoreAt" | "presetNew" | "presetDelete" | "knobAssign" | "midiSend" | "action";

export const TUNER_ON = "root\\settings\\tuner\\on_off";
export const TUNER_REF = "root\\settings\\tuner\\tuner\\ref";

/** The only `root\sys` nodes allowed on a pedal: the Wi-Fi network name and password. */
export const WIFI_SSID = "root\\sys\\wifi\\ssid";
export const WIFI_PASSWORD = "root\\sys\\wifi\\password";

const under = (path: string, base: string) => {
  const p = path.toLowerCase();
  return p === base || p.startsWith(`${base}\\`);
};

const WHAT: Record<Exclude<WriteKind, "value" | "presetSelect" | "chain" | "presetSave" | "presetStore" | "presetDelete" | "presetMove" | "presetStoreAt" | "presetNew">, string> = {
  model: "Changing models",
  knobAssign: "Assigning knobs",
  midiSend: "Sending MIDI",
  action: "Settings actions",
};

/** `null` if the write may be sent over `source`, otherwise the reason to show the user. */
export function hardwareBlock(source: string | null, kind: WriteKind, path = ""): string | null {
  if (source === "sim" || source === null) return null;
  const no = (what: string) => `${what} is simulator only on this connection (not confirmed on the pedal yet).`;
  if (kind === "presetSelect") return null;
  if (kind === "chain" || kind === "presetSave" || kind === "presetStore" || kind === "presetDelete" || kind === "presetMove" || kind === "presetStoreAt" || kind === "presetNew") return null;
  if (kind !== "value") return no(WHAT[kind]);
  if (path === TUNER_ON || path === TUNER_REF) return null;
  if (/\\ctl[^\\]*\\lnk[^\\]*$/i.test(path)) return no("Assigning knobs");
  if (under(path, "root\\app\\router") || under(path, "root\\app\\preset")) return no("Writing the router or preset directly");
  if (under(path, "root\\app")) return null;
  if (path.toLowerCase() === WIFI_SSID || path.toLowerCase() === WIFI_PASSWORD) return null;
  if (under(path, "root\\sys")) return no("Writing system values");
  if (under(path, "root\\settings")) return no("Changing settings");
  return no("Writing outside the effect blocks");
}

/** True when a write of this kind/path may be sent on `source`. */
export const hardwareWritable = (source: string | null, kind: WriteKind, path = "") => hardwareBlock(source, kind, path) === null;
