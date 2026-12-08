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
  downloading = $state(false);
  /** The update for `available` is downloaded and verified, ready to install. */
  ready = $state(false);
  /** "Later" on the connection screen: stop offering it there until the next launch. */
  dismissed = $state(false);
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
      const found = await invoke<UpdateInfo | null>("update_check");
      if (found?.version !== this.available?.version) { this.ready = false; this.dismissed = false; }
      this.available = found;
      if (!silent && !this.available) this.status = t("prefs.updates.latest");
    } catch (e) {
      if (!silent) this.status = e instanceof Error ? e.message : String(e);
    } finally {
      this.checking = false;
    }
  }

  /** Download the update in the background (no pedal needed) so installing is quick. Does not restart. */
  async download(): Promise<void> {
    if (!this.available || this.downloading || this.ready || this.installing) return;
    this.downloading = true;
    this.status = "";
    try {
      await invoke("update_download");
      this.ready = true;
    } catch (e) {
      this.status = e instanceof Error ? e.message : String(e);
    } finally {
      this.downloading = false;
    }
  }

  /** Download (if not already), install and restart. Asks about unsaved edits first, since the app restarts. */
  async install(): Promise<void> {
    if (!this.available || this.installing || this.downloading) return;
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
