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

  // --- installing from a file (desktop, Development features; the file stays in the backend, the page only sees its name and size)
  file = $state<{ name: string; size: number } | null>(null);
  installing = $state(false);
  /** Bytes the pedal has acknowledged, and the file size, while installing. */
  progress = $state({ done: 0, total: 0 });
  /** "" or what to tell the user: the error, or that everything was sent. */
  installNote = $state("");
  installed = $state(false);

  /** Ask the backend for a firmware file (system dialog). Nothing is sent to the pedal. */
  async choose(): Promise<void> {
    if (!inTauri() || this.installing) return;
    this.installNote = "";
    this.installed = false;
    try {
      const f = await invoke<{ name: string; size: number } | null>("firmware_choose_file");
      if (f) this.file = f;
    } catch (e) {
      this.file = null;
      this.installNote = e instanceof Error ? e.message : String(e);
    }
  }

  async clearFile(): Promise<void> {
    this.file = null;
    if (inTauri()) await invoke("firmware_clear");
  }

  /** Send the chosen file to the pedal (which must be in update mode; the backend checks that and the hardware gate). */
  async install(): Promise<void> {
    if (!inTauri() || !this.file || this.installing) return;
    this.installing = true;
    this.installed = false;
    this.installNote = "";
    this.progress = { done: 0, total: this.file.size };
    let off: (() => void) | undefined;
    try {
      const { listen } = await import("@tauri-apps/api/event");
      off = await listen<{ done: number; total: number }>("firmware-progress", (e) => { this.progress = e.payload; });
      await invoke("firmware_install");
      this.installed = true;
      this.installNote = t("prefs.fw.install.done");
    } catch (e) {
      this.installNote = e instanceof Error ? e.message : String(e);
    } finally {
      off?.();
      this.installing = false;
    }
  }

  async openPage(core = false): Promise<void> {
    if (inTauri()) await invoke("firmware_open_page", core ? { core } : {});
    else window.open(`https://sonulab.com/stompstation${core ? "core" : "pro"}/`, "_blank", "noopener,noreferrer");
  }
}

export const firmware = new Firmware();
