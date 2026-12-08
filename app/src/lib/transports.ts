import type { Discovered, Source } from "./api";
import { t } from "./i18n.svelte";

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
    if (active === id) return mk("active", t("chrome.transport.connectedOver", { label }));
    if (!supported.includes(id)) {
      return mk("unsupported", t(id === "usb" ? "chrome.transport.usbUnsupported" : "chrome.transport.bleUnsupported"));
    }
    if (hit) return mk("available", t("chrome.transport.canReach", { label }));
    if (id === "ble" && !looked.bluetooth) return mk("unknown", t("chrome.transport.bleNotScanned"));
    if (!looked.checked) return mk("unknown", t("chrome.transport.looking", { label }));
    if (id === "usb") return mk("unavailable", t("chrome.transport.usbNone"));
    if (id === "wifi") return mk("unavailable", t("chrome.transport.wifiNone"));
    return mk("unavailable", t("chrome.transport.bleNone"));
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

/** Bluetooth signal strength in words: strong at -60 dBm or better, fair down to -75, weak below. */
export type SignalLevel = "strong" | "fair" | "weak";
export function signalLevel(dbm: number): SignalLevel {
  return dbm >= -60 ? "strong" : dbm >= -75 ? "fair" : "weak";
}
