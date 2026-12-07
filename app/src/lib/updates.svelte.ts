// Update check and install (desktop app only; the Rust side is src-tauri/src/updater.rs).
import { invoke } from "@tauri-apps/api/core";
import { inTauri } from "./api";
import { store } from "./store.svelte";
import { t } from "./i18n.svelte";
import { loadAutoUpdate, saveAutoUpdate } from "./prefs";

export interface UpdateInfo { version: string; current: string; notes: string | null }

class Updates {
  auto = $state(loadAutoUpdate());
  checking = $state(false);
  installing = $state(false);
  available = $state<UpdateInfo | null>(null);
  /** Result of the last manual check ("" before one): "Up to date", or an error message. */
  status = $state("");

  setAuto(on: boolean) { this.auto = on; saveAutoUpdate(on); }

  /** Ask the release feed. `silent` (the check at startup) says nothing when up to date or offline. */
  async check(silent = false): Promise<void> {
    if (!inTauri() || this.checking || this.installing) return;
    this.checking = true;
    if (!silent) this.status = "";
    try {
      this.available = await invoke<UpdateInfo | null>("update_check");
      if (!silent && !this.available) this.status = t("prefs.updates.latest");
    } catch (e) {
      if (!silent) this.status = e instanceof Error ? e.message : String(e);
    } finally {
      this.checking = false;
    }
  }

  /** Download, install and restart. Asks about unsaved edits first, since the app restarts. */
  async install(): Promise<void> {
    if (!this.available || this.installing) return;
    if (!(await store.confirmDiscard("quit"))) return;
    this.installing = true;
    this.status = "";
    try {
      await invoke("update_install");
    } catch (e) {
      this.status = e instanceof Error ? e.message : String(e);
      this.installing = false;
    }
  }
}

export const updates = new Updates();
