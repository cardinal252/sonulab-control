<script lang="ts">
  import { onMount } from "svelte";
  import { store } from "../lib/store.svelte";
  import * as api from "../lib/api";
  import { hardwareBlock } from "../lib/policy";
  import { t } from "../lib/i18n.svelte";

  const WIFI_SSID = "root\\sys\\wifi\\ssid";
  let ssid = $state("");
  let password = $state("");
  let link = $state("");
  let busy = $state(false);
  let error = $state("");
  let result = $state("");
  const blocked = $derived(hardwareBlock(store.source, "value", WIFI_SSID));
  const label = $derived(link === "CONNECTED" ? t("chrome.wifi.connected") : link === "DISCONNECTED" || link === "" ? t("chrome.wifi.notConnected") : link.charAt(0) + link.slice(1).toLowerCase());

  onMount(() => {
    void api.wifiState().then((s) => (link = s)).catch(() => {});
    // Show the network the pedal has stored, unless the user has already started typing one.
    void api.wifiNetwork().then((n) => { if (!ssid) ssid = n; }).catch(() => {});
  });

  async function join() {
    error = "";
    result = "";
    if (!store.requireEditing("change the Wi-Fi network")) return;
    if (blocked) { store.notice = blocked; return; }
    busy = true;
    try {
      link = await api.joinWifi(ssid, password);
      password = ""; // never kept after sending
      result = link === "CONNECTED" ? t("chrome.wifi.joined", { ssid }) : t("chrome.wifi.sent");
      for (let i = 0; i < 5 && link !== "CONNECTED"; i++) {
        await new Promise((r) => setTimeout(r, 1500));
        link = await api.wifiState().catch(() => link);
      }
      result = link === "CONNECTED" ? t("chrome.wifi.joined", { ssid }) : t("chrome.wifi.sentBut", { state: label });
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    } finally {
      busy = false;
    }
  }
</script>

<div data-testid="wifi-card">
  <h3>Wi-Fi</h3>
  <form class="card" onsubmit={(e) => { e.preventDefault(); void join(); }}>
    <div class="row"><span class="lbl">{t("chrome.wifi.status")}</span><span class="val" data-testid="wifi-status">{label}</span></div>
    <label class="row"><span class="lbl">{t("chrome.wifi.ssid")}</span>
      <input data-testid="wifi-ssid" bind:value={ssid} maxlength="32" autocomplete="off" autocapitalize="off" spellcheck="false" />
    </label>
    <label class="row"><span class="lbl">{t("chrome.wifi.password")}</span>
      <input data-testid="wifi-password" type="password" bind:value={password} maxlength="63" autocomplete="off" autocapitalize="off" spellcheck="false" />
    </label>
    <div class="row">
      <span class="grow"></span>
      <button type="submit" class="join" data-testid="wifi-join" disabled={busy || !ssid}>{busy ? t("chrome.wifi.joining") : t("chrome.wifi.join")}</button>
    </div>
  </form>
  {#if result}<p class="note ok" role="status" data-testid="wifi-result">{result}</p>{/if}
  {#if error}<p class="note err" role="alert" data-testid="wifi-error">{error}</p>{/if}
  <p class="note">{blocked ?? t("chrome.wifi.note")}</p>
</div>

<style>
  h3 { margin: 0 0 6px 14px; font-size: 11px; font-weight: 600; color: var(--muted); }
  .card { background: var(--color-surface); border-radius: var(--radius-group); overflow: hidden; }
  .row { min-height: 52px; padding: 0 14px; display: flex; align-items: center; gap: 12px; border-bottom: 1px solid var(--color-separator); }
  .row:last-child { border-bottom: 0; }
  .lbl { flex: 1; } .val { color: var(--muted); } .grow { flex: 1; }
  .row input:not([type="checkbox"]) { width: 55%; height: var(--size-touch); padding: 0 12px; border-radius: var(--radius-control); border: 1px solid var(--color-track); background: var(--fill); color: var(--color-text); font: inherit; }
  .join { min-height: var(--size-touch); padding: 0 16px; border-radius: var(--radius-control); background: var(--color-accent); color: var(--color-white); font-weight: 600; }
  .join:disabled { opacity: 0.45; cursor: not-allowed; }
  .note { margin: 6px 14px 0; font-size: 11px; color: var(--color-text-tertiary); }
  .ok { color: var(--color-text); font-size: 12px; }
  .err { color: var(--color-danger); font-size: 12px; }
</style>
