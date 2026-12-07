import type { Discovered, Source } from "./api";

/** The three ways to reach the pedal, fastest first (USB, then Wi-Fi, then Bluetooth). */
export type Transport = "usb" | "wifi" | "ble";
export const TRANSPORTS: Transport[] = ["usb", "wifi", "ble"];
const NAME: Record<Transport, string> = { usb: "USB", wifi: "Wi-Fi", ble: "Bluetooth" };

/**
 * `active`: the connection in use. `available`: found, so a click switches to it. `unavailable`: looked
 * for and not found. `unsupported`: this build cannot open it. `unknown`: not looked for (yet), so a
 * click just tries it.
 */
export type TransportState = "active" | "available" | "unavailable" | "unsupported" | "unknown";
export interface TransportInfo { id: Transport; label: string; state: TransportState; detail: string; address: string | null }

/** What the last look for pedals covered. `bluetooth` is false when Bluetooth was not scanned. */
export interface Looked { found: Discovered[]; checked: boolean; bluetooth: boolean }

export function transportInfo(active: Source | null, supported: string[], looked: Looked): TransportInfo[] {
  return TRANSPORTS.map((id) => {
    const label = NAME[id];
    const hit = looked.found.find((d) => d.source === id);
    const address = hit?.address ?? null;
    const mk = (state: TransportState, detail: string): TransportInfo => ({ id, label, state, detail, address });
    if (active === id) return mk("active", `Connected over ${label}.`);
    if (!supported.includes(id)) {
      return mk("unsupported", id === "usb" ? "USB is not supported on this device." : "Bluetooth is not supported on this device.");
    }
    if (hit) return mk("available", `${label} can reach the pedal too. Click to switch to it.`);
    if (id === "ble" && !looked.bluetooth) return mk("unknown", "Bluetooth is not scanned in the background. Click to try connecting over it.");
    if (!looked.checked) return mk("unknown", `Looking for ${label}…`);
    if (id === "usb") return mk("unavailable", "No USB data connection found. Plug the pedal in with a data cable: a charge-only cable carries power but no data, and the app cannot tell it from no cable.");
    if (id === "wifi") return mk("unavailable", "The pedal was not found on this Wi-Fi network.");
    return mk("unavailable", "The pedal was not found over Bluetooth.");
  });
}

/** The quickest of the pedals found: USB, then Wi-Fi, then Bluetooth. */
export function fastest(found: Discovered[]): Discovered | undefined {
  for (const id of TRANSPORTS) {
    const d = found.find((f) => f.source === id);
    if (d) return d;
  }
  return undefined;
}
