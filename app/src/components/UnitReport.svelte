<script lang="ts">
  import { inTauri, saveTextFile } from "../lib/api";
  import { store } from "../lib/store.svelte";
  import { buildUnitReport, reportFileName } from "../lib/unitReport";
  import { t } from "../lib/i18n.svelte";

  let note = $state("");
  let status = $state("");

  async function appVersion(): Promise<string> {
    if (!inTauri()) return "browser";
    try { return (await import("@tauri-apps/api/app")).getVersion(); } catch { return "unknown"; }
  }
  async function make(): Promise<string> {
    const tree = store.tree;
    if (!tree) throw new Error(t("prefs.report.none"));
    return buildUnitReport({ tree, source: store.source, appVersion: await appVersion(), platform: navigator.platform || undefined, note });
  }
  async function copy() {
    try { await navigator.clipboard.writeText(await make()); status = t("prefs.report.copied"); }
    catch (e) { status = t("prefs.report.fail", { error: e instanceof Error ? e.message : String(e) }); }
  }
  async function save() {
    try {
      const tree = store.tree;
      const where = await saveTextFile(tree ? reportFileName(tree) : "unit-report.txt", await make());
      status = where ? t("prefs.report.saved", { where }) : "";
    } catch (e) { status = t("prefs.report.fail", { error: e instanceof Error ? e.message : String(e) }); }
  }
</script>

<div class="rep" data-testid="unit-report">
  <p class="dim small first">{t("prefs.report.intro")}</p>
  <label class="small" for="unit-report-note">{t("prefs.report.noteLabel")}</label>
  <textarea id="unit-report-note" data-testid="unit-report-note" rows="2" maxlength="2000" placeholder={t("prefs.report.notePlaceholder")} bind:value={note}></textarea>
  <div class="btns">
    <button type="button" data-testid="unit-report-save" disabled={!store.tree} onclick={save}>{t("prefs.report.save")}</button>
    <button type="button" data-testid="unit-report-copy" disabled={!store.tree} onclick={copy}>{t("prefs.report.copy")}</button>
  </div>
  {#if status}<p class="dim small" role="status" data-testid="unit-report-status">{status}</p>{/if}
</div>

<style>
  .rep { padding: 8px 14px 12px; }
  .small { font-size: 12px; margin: 6px 0 0; display: block; }
  .first { margin-top: 0; }
  textarea { width: 100%; box-sizing: border-box; margin-top: 4px; padding: 8px; border-radius: var(--radius-control); background: var(--fill); color: inherit; font: inherit; resize: vertical; }
  .btns { display: flex; gap: 10px; flex-wrap: wrap; margin: 8px 0; }
  button { min-height: var(--size-touch); padding: 0 18px; border-radius: var(--radius-control); background: var(--fill); }
</style>
