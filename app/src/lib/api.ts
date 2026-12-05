// Backend access. In the desktop app this calls Rust (Tauri commands); in a plain
// browser it serves the bundled fixture, which is what the UI tests and previews use.
import { Tree, isEditable, validateModel, validateWrite, type RawNode, type ValueChange } from "./model";
import { ROUTER, chainToValue, parseChain, moved, validateRouter } from "./chain";

export type Source = "usb" | "ble" | "wifi" | "sim";
export const sourceLabel = (s: Source | string | null) =>
  s === "usb" ? "USB" : s === "ble" ? "Bluetooth" : s === "wifi" ? "Wi-Fi" : "Demo";
export interface Snapshot { source: Source; name: string; version: string; nodes: RawNode[] }

export const inTauri = () => typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

async function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(cmd, args);
}

/** Browser demo: an in-memory stand-in for the device so editing can be tried and tested. */
let demo: Tree | null = null;
let demoBase = new Map<string, unknown>();

/** A pedal the start screen found and how to reach it (`address` is the USB port path or the Wi-Fi `host:port`). */
export interface Discovered { source: Exclude<Source, "sim">; name: string; address: string | null }

/** Look for pedals over USB and on the network, and over Bluetooth when `bluetooth` is set (the first
 * Bluetooth scan makes the system ask for permission, so it is only done on request). Empty in the browser build. */
export async function scan(bluetooth = false): Promise<Discovered[]> {
  return inTauri() ? invoke<Discovered[]>("scan", { bluetooth }) : [];
}

/** `address` (`host:port`) is only used for Wi-Fi; without it the pedal is found on the network. */
export async function connect(source: Source, address?: string): Promise<Snapshot> {
  if (inTauri()) return invoke<Snapshot>("connect", { source, address: address?.trim() || null });
  if (source !== "sim") throw new Error("USB, Bluetooth and Wi-Fi need the desktop app. Use the demo in the browser.");
  const res = await fetch("/tree.json");
  if (!res.ok) throw new Error(`demo data not found (${res.status})`);
  const data = await res.json();
  demo = new Tree(structuredClone(data.nodes));
  demoBase = new Map(Array.from(demo.nodes, ([p, n]) => [p, structuredClone(n.value)] as [string, unknown]));
  return { source, ...data };
}

export async function refresh(): Promise<ValueChange[]> {
  return inTauri() ? invoke<ValueChange[]>("refresh") : [];
}

/** Read-only: re-read a few `root\\app` parameters and return only those that changed (Live mode's dials). */
export async function refreshPaths(paths: string[]): Promise<ValueChange[]> {
  return inTauri() ? invoke<ValueChange[]>("refresh_paths", { paths }) : [];
}

/**
 * Live tuner samples. In the desktop app a Rust thread polls the pedal (~30 Hz, one read per tick)
 * and pushes `tuner` events; the browser demo has no signal. Returns a function that stops it.
 */
export async function startTuner(onSample: (s: import("./tuner").TunerSample) => void, onError: (msg: string) => void): Promise<() => void> {
  if (!inTauri()) return () => {};
  const { listen } = await import("@tauri-apps/api/event");
  const offs: (() => void)[] = [];
  try {
    offs.push(await listen<import("./tuner").TunerSample>("tuner", (e) => onSample(e.payload)));
    offs.push(await listen<string>("tuner-error", (e) => onError(String(e.payload))));
    await invoke("start_tuner");
  } catch (e) {
    offs.forEach((f) => f()); // do not leave listeners behind when the poll could not start
    throw e;
  }
  return () => {
    offs.forEach((f) => f());
    void invoke("stop_tuner").catch(() => {});
  };
}

/** Write one parameter. Resolves to the value the device reports back; rejects with a message. */
export async function writeValue(path: string, value: unknown): Promise<ValueChange> {
  if (inTauri()) return invoke<ValueChange>("write_value", { path, value });
  if (!demo) throw new Error("not connected");
  const v = validateWrite(demo, path, value);
  demo.apply([{ path, value: v }]);
  return { path, value: demo.get(path)!.value };
}

const need = () => demo ?? (() => { throw new Error("not connected"); })();
const PRESET = "root\\app\\preset";

/** Tell the backend whether editing is unlocked; it refuses every write while locked. */
export async function setEditing(on: boolean): Promise<void> {
  if (inTauri()) await invoke("set_editing", { on });
}

/** Switch preset by name; resolves to every value that changed under root\app. */
export async function selectPreset(name: string): Promise<ValueChange[]> {
  if (inTauri()) return invoke<ValueChange[]>("select_preset", { name });
  const t = need();
  const list = t.get("root\\presets")?.value;
  const idx = Array.isArray(list) ? list.indexOf(name) : -1;
  if (!name || idx < 0) throw new Error(`unknown preset: ${name}`);
  const before = new Map([...t.nodes.entries()].map(([p, n]) => [p, JSON.stringify(n.value)]));
  // Same canned variants as the Rust simulator: reset to the capture, then tweak per preset.
  for (const [p, v] of demoBase) if (p.startsWith("root\\app\\") && p !== PRESET) t.apply([{ path: p, value: structuredClone(v) }]);
  t.apply([{ path: PRESET, value: name }]);
  if (idx > 0) {
    ["gate", "comp", "drive", "ir", "eq"].forEach((b, k) => t.apply([{ path: `root\\app\\${b}\\on_off`, value: (idx >> k) & 1 ? "ON" : "OFF" }]));
    if (idx % 2 === 1) { const c = parseChain(t); if (c) t.apply([{ path: ROUTER, value: chainToValue(moved(c, 0, 3)) }]); }
  }
  return [...t.nodes.entries()].filter(([p, n]) => before.get(p) !== JSON.stringify(n.value)).map(([path, n]) => ({ path, value: n.value }));
}

/** Choose a NAM/IR/drive model by name. Simulator only: the real write is unconfirmed. */
export async function selectModel(path: string, name: string): Promise<ValueChange[]> {
  if (inTauri()) return invoke<ValueChange[]>("select_model", { path, name });
  const t = need();
  const v = validateModel(t, path, name);
  t.apply([{ path, value: v }]);
  return [{ path, value: v }];
}

/** Write a whole new chain list. */
export async function setChain(value: unknown): Promise<ValueChange[]> {
  if (inTauri()) return invoke<ValueChange[]>("set_chain", { value });
  const t = need();
  const v = validateRouter(t, value);
  t.apply([{ path: ROUTER, value: v }]);
  return [{ path: ROUTER, value: v }];
}

/** Save the current state into the selected preset. Simulator only for now. */
export async function savePreset(): Promise<void> {
  if (inTauri()) return invoke<void>("save_preset");
  need();
}

/** Reorder presets (`dmove`). Simulator only: the real device's reply is unconfirmed. */
export async function movePreset(from: number, to: number): Promise<ValueChange[]> {
  if (inTauri()) return invoke<ValueChange[]>("move_preset", { from, to });
  const t = need();
  const list = [...(t.get("root\\presets")?.value as string[])];
  if (!(from >= 0 && to >= 0 && from < list.length && to < list.length)) throw new Error("preset index out of range");
  list.splice(to, 0, ...list.splice(from, 1));
  t.apply([{ path: "root\\presets", value: list }]);
  return [{ path: "root\\presets", value: list }];
}

/**
 * Store a new preset in `slot` (an empty one; the first empty slot when omitted) and make it the active preset.
 * With `blank` the sound starts blank (free chain slots emptied, what is left at its defaults, as VoidX's Clear
 * Chain does); without it the current sound is stored under the new name.
 */
export async function storePreset(name: string, slot?: number, blank = false): Promise<ValueChange[]> {
  if (inTauri()) return invoke<ValueChange[]>("store_preset", { name, slot: slot ?? null, blank });
  const t = need();
  const n = name.trim();
  if (!n || n.length > 32) throw new Error("a preset name must be 1 to 32 characters");
  const list = [...(t.get("root\\presets")?.value as string[])];
  if (list.some((p) => p.toLowerCase() === n.toLowerCase())) throw new Error(`a preset called "${n}" already exists`);
  const at = slot ?? list.indexOf("");
  if (at < 0) throw new Error("every preset slot is in use");
  if (list[at] !== "") throw new Error("that preset slot is not empty");
  list[at] = n;
  const out: ValueChange[] = [];
  if (blank) out.push(...blankChanges(t));
  out.push({ path: "root\\presets", value: list }, { path: PRESET, value: n });
  t.apply(out);
  return out;
}

/** What a blank sound changes in the demo tree: free chain slots emptied, the blocks that stay set to their defaults. */
function blankChanges(t: Tree): ValueChange[] {
  const c = parseChain(t);
  if (!c) return [];
  const out: ValueChange[] = [];
  const slots = c.slots.map((s, i) => (c.fixed[i] ? s : ""));
  if (slots.some((s, i) => s !== c.slots[i])) out.push({ path: ROUTER, value: chainToValue({ ...c, slots }) });
  for (const block of slots.filter(Boolean)) {
    for (const [path, node] of t.nodes) {
      if ((path === block || path.startsWith(`${block}\\`)) && "def" in node.meta && (node.type === "float" || node.type === "enum")) {
        if (JSON.stringify(node.value) !== JSON.stringify(node.meta.def)) out.push({ path, value: node.meta.def });
      }
    }
  }
  return out;
}

/** Delete the preset in `slot`, leaving it empty. On the pedal it is a blank-record write, confirmed 2026-12-05. */
export async function deletePreset(slot: number): Promise<ValueChange[]> {
  if (inTauri()) return invoke<ValueChange[]>("delete_preset", { slot });
  const t = need();
  const list = [...(t.get("root\\presets")?.value as string[])];
  if (!list[slot]) throw new Error("that preset slot is already empty");
  if (list.filter(Boolean).length < 2) throw new Error("the last preset cannot be deleted");
  list[slot] = "";
  t.apply([{ path: "root\\presets", value: list }]);
  return [{ path: "root\\presets", value: list }];
}

/** Assign a parameter (path, "" to clear) to a Live knob's controller. Simulator only: where the pedal keeps it is a guess. */
export async function assignKnob(ctl: string, target: string): Promise<ValueChange[]> {
  if (inTauri()) return invoke<ValueChange[]>("assign_knob", { ctl, target });
  const t = need();
  const n = t.get(target);
  if (!t.get(`${ctl}\\lnk1`)) throw new Error(`${ctl}: not a controller`);
  if (target && !(n && n.type === "float" && target.startsWith("root\\app\\") && isEditable(n))) throw new Error(`${target}: not a parameter that can be assigned`);
  const out = ["lnk1", "lnk2", "lnk3"].map((k, i) => ({ path: `${ctl}\\${k}`, value: i === 0 ? target : "" })).filter((c) => t.get(c.path));
  t.apply(out);
  return out;
}

export interface MidiResult { note: string; changes: ValueChange[] }

/**
 * Send a MIDI test message (channel 1-16). Simulator only: a real pedal takes MIDI on its own input,
 * which the app cannot reach yet. The note says what the pedal did with it.
 */
export async function sendMidi(kind: "pc" | "cc", channel: number, number: number, value = 0): Promise<MidiResult> {
  if (inTauri()) return invoke<MidiResult>("send_midi", { kind, channel, number, value });
  const t = need();
  if (!Number.isInteger(channel) || channel < 1 || channel > 16) throw new Error("MIDI channel must be 1 to 16");
  if (![number, value].every((x) => Number.isInteger(x) && x >= 0 && x <= 127)) throw new Error("MIDI numbers and values must be 0 to 127");
  const listens = Number(t.get("root\\settings\\misc\\midi_a")?.value ?? 0);
  if (channel - 1 !== listens) return { note: `ignored: the pedal listens on channel ${listens + 1}`, changes: [] };
  const ctrls = [...t.nodes.values()].filter((n) => n.type === "ctrl");
  const switched = async (name: string): Promise<MidiResult> => ({ note: `switched to preset ${name}`, changes: await selectPreset(name) });
  const list = ((t.get("root\\presets")?.value as string[]) ?? []);
  if (kind === "pc") {
    const prog = ctrls.find((n) => n.meta.src === "midipc")?.value;
    const slot = Array.isArray(prog) ? prog.findIndex((p: number, i: number) => p === number && (i === 0 || number !== 0)) : -1;
    return list[slot] ? switched(list[slot]) : { note: `ignored: no preset answers to PC ${number}`, changes: [] };
  }
  const target = ctrls.find((n) => n.meta.src === "midicc" && Number(n.value) === number)?.meta.ref as string | undefined;
  if (!target) return { note: `ignored: no control is mapped to CC ${number}`, changes: [] };
  if (target === "root\\pst_up" || target === "root\\pst_down") {
    const names = list.filter(Boolean);
    const i = names.indexOf(String(t.get(PRESET)?.value));
    const next = names[(i + (target.endsWith("up") ? 1 : -1) + names.length) % names.length];
    return switched(next);
  }
  const n = t.get(target);
  let v: unknown;
  if (n?.type === "enum" && Array.isArray(n.meta.options) && n.meta.options.includes("ON") && n.meta.options.includes("OFF")) v = value >= 64 ? "ON" : "OFF";
  else if (n?.type === "float") { const { min = 0, max = 1 } = n.meta; v = min + (max - min) * (value / 127); }
  else return { note: `ignored: CC ${number} targets something it cannot set`, changes: [] };
  t.apply([{ path: target, value: v }]);
  return { note: `set ${target} ${typeof v === "number" ? `to ${v.toFixed(2)}` : v}`, changes: [{ path: target, value: v }] };
}

/** Swap two presets' slots. Simulator only, like reorder. */
export async function swapPresets(a: number, b: number): Promise<ValueChange[]> {
  if (inTauri()) return invoke<ValueChange[]>("swap_presets", { a, b });
  const t = need();
  const list = [...(t.get("root\\presets")?.value as string[])];
  if (!(a >= 0 && b >= 0 && a < list.length && b < list.length)) throw new Error("preset index out of range");
  [list[a], list[b]] = [list[b], list[a]];
  t.apply([{ path: "root\\presets", value: list }]);
  return [{ path: "root\\presets", value: list }];
}

/** Browser demo only: stands in for the pedal's Wi-Fi state. */
let demoWifi = "DISCONNECTED";

/** Give the pedal a Wi-Fi network; resolves to the pedal's state afterwards. Values are never kept. */
export async function joinWifi(ssid: string, password: string): Promise<string> {
  if (inTauri()) return invoke<string>("join_wifi", { ssid, password });
  if (!ssid || ssid.length > 32) throw new Error("the network name must be 1 to 32 characters");
  if (password && (password.length < 8 || password.length > 63)) throw new Error("the password must be 8 to 63 characters (or empty for an open network)");
  return (demoWifi = "CONNECTED");
}

export async function wifiState(): Promise<string> {
  return inTauri() ? invoke<string>("wifi_state") : demoWifi;
}

export async function disconnect(): Promise<void> {
  demo = null;
  demoWifi = "DISCONNECTED";
  if (inTauri()) await invoke("disconnect");
}

/** Whether the start screen should include Bluetooth in its first scan (release builds). */
export async function bluetoothDefault(): Promise<boolean> {
  return inTauri() ? invoke<boolean>("bluetooth_default").catch(() => false) : false;
}
