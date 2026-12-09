// Firmware check: is the connected pedal on the newest firmware the vendor lists? (Rust side: src-tauri/src/firmware.rs.)
// Read-only: it never downloads firmware or writes to the pedal; "Open page" sends the user to the vendor's own page.
import { invoke } from "@tauri-apps/api/core";
import { inTauri } from "./api";
import { t } from "./i18n.svelte";

export type FirmwareCheck =
  | { state: "upToDate"; latest: string }
  | { state: "newer"; latest: string; url: string }
  | { state: "ahead"; latest: string }
  | { state: "unknown" };

class Firmware {
  checking = $state(false);
  result = $state<FirmwareCheck | null>(null);
  /** The version the result is for, so a result is not shown against a different pedal. */
  for = $state("");
  /** Error from the last manual check ("" when none). */
  error = $state("");

  /** Compare `current` (the pedal's reported version) with the vendor's list. Safe to call with no pedal: does nothing. */
  async check(current: string, silent = false, core = false): Promise<void> {
    if (!inTauri() || !current || this.checking) return;
    this.checking = true;
    if (!silent) this.error = "";
    try {
      this.result = await invoke<FirmwareCheck>("firmware_check", core ? { current, core } : { current });
      this.for = current;
    } catch (e) {
      if (!silent) this.error = e instanceof Error ? e.message : String(e);
    } finally {
      this.checking = false;
    }
  }

  /** The result if it belongs to `current`, else null. */
  resultFor(current: string): FirmwareCheck | null {
    return this.result && this.for === current ? this.result : null;
  }

  /** One line for the About card. */
  line(current: string): string {
    if (this.error) return this.error;
    const r = this.resultFor(current);
    if (!r) return t("prefs.fw.notChecked");
    switch (r.state) {
      case "newer": return t("prefs.fw.newer", { version: r.latest });
      case "upToDate": return t("prefs.fw.latest", { version: r.latest });
      case "ahead": return t("prefs.fw.ahead", { version: r.latest });
      default: return t("prefs.fw.unknown");
    }
  }

  async openPage(core = false): Promise<void> {
    if (inTauri()) await invoke("firmware_open_page", core ? { core } : {});
    else window.open(`https://sonulab.com/stompstation${core ? "core" : "pro"}/`, "_blank", "noopener,noreferrer");
  }
}

export const firmware = new Firmware();
