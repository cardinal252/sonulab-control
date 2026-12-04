// Small per-viewer preferences kept in localStorage. Every access is guarded: storage can
// be missing or blocked, and the UI must work without it.
export type ControlStyle = "sliders" | "dials";

function get(key: string): string | null {
  try { return localStorage.getItem(key); } catch { return null; }
}
function set(key: string, value: string) {
  try { localStorage.setItem(key, value); } catch { /* ignore */ }
}

export const loadControlStyle = (): ControlStyle => (get("stomp.controlStyle") === "dials" ? "dials" : "sliders");
export const saveControlStyle = (v: ControlStyle) => set("stomp.controlStyle", v);

/** Sidebar visibility is remembered per device (by its name). Defaults to shown. */
export const loadSidebar = (device: string): boolean => get(`stomp.sidebar.${device}`) !== "hidden";
export const saveSidebar = (device: string, open: boolean) => set(`stomp.sidebar.${device}`, open ? "shown" : "hidden");

export type TunerStyle = "needle" | "strobe";
export const loadTunerStyle = (): TunerStyle => (get("stomp.tunerStyle") === "strobe" ? "strobe" : "needle");
export const saveTunerStyle = (v: TunerStyle) => set("stomp.tunerStyle", v);
