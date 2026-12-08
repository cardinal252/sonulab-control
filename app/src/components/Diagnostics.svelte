<script lang="ts">
  import { clearDiagnostics, diagnosticsReport, inTauri, saveTextFile, setDiagnostics } from "../lib/api";
  import { loadDiagnostics, saveDiagnostics } from "../lib/prefs";
  import Switch from "./Switch.svelte";
  import { t } from "../lib/i18n.svelte";

  let on = $state(loadDiagnostics());
  let note = $state("");

  async function toggle(next: boolean) {
    note = "";
    try {
      await setDiagnostics(next);
      on = next;
      saveDiagnostics(next);
    } catch (e) { note = t("chrome.diag.changeFail", { error: e instanceof Error ? e.message : String(e) }); }
  }
  async function copy() {
    try { await navigator.clipboard.writeText(await diagnosticsReport()); note = t("chrome.diag.copied"); }
    catch { note = t("chrome.diag.copyFail"); }
  }
  async function save() {
    try {
      const where = await saveTextFile("stompstation-diagnostics.txt", await diagnosticsReport());
      note = where ? t("chrome.diag.saved", { where }) : "";
    } catch (e) { note = t("chrome.diag.saveFail", { error: e instanceof Error ? e.message : String(e) }); }
  }
  async function clear() { await clearDiagnostics(); note = t("chrome.diag.cleared"); }
</script>

{#if inTauri()}
  <div class="diag" data-testid="diagnostics">
    <div class="line">
      <span class="lbl">{t("chrome.diag.label")}</span>
      <Switch {on} label={t("chrome.diag.label")} testid="diag-switch" onchange={toggle} />
    </div>
    <p class="dim small">{t("chrome.diag.intro")}</p>
    {#if on}
      <div class="btns">
        <button type="button" data-testid="diag-copy" onclick={copy}>{t("chrome.diag.copyLog")}</button>
        <button type="button" data-testid="diag-save" onclick={save}>{t("chrome.diag.saveLog")}</button>
        <button type="button" data-testid="diag-clear" onclick={clear}>{t("chrome.common.clear")}</button>
      </div>
    {/if}
    {#if note}<p class="dim small" role="status" data-testid="diag-note">{note}</p>{/if}
  </div>
{/if}

<style>
  .diag { padding: 8px 14px 12px; }
  .line { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
  .lbl { font-size: 14px; }
  .btns { display: flex; gap: 10px; flex-wrap: wrap; margin: 8px 0; }
  button { min-height: var(--size-touch); padding: 0 18px; border-radius: var(--radius-control); background: var(--fill); }
  .small { font-size: 12px; margin: 6px 0 0; }
</style>
