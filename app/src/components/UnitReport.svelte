<script lang="ts">
  import { inTauri, saveTextFile, sourceLabel, unitReportData, type Source } from "../lib/api";
  import { Tree } from "../lib/model";
  import { store } from "../lib/store.svelte";
  import { buildUnitReport, reportFileName } from "../lib/unitReport";
  import { t } from "../lib/i18n.svelte";

  /** On the start screen there is no connection: the report connects once to the chosen link, reads, and lets go. */
  let { offline = false, sources = ["usb", "ble", "wifi"], address = "" }: { offline?: boolean; sources?: string[]; address?: string } = $props();
  let note = $state("");
  let status = $state("");
  let working = $state(false);
  const choices = $derived(sources.filter((s): s is Source => s === "usb" || s === "ble" || s === "wifi"));
  let via = $state<Source>("usb");
  $effect(() => { if (offline && choices.length && !choices.includes(via)) via = choices[0]; });

  async function appVersion(): Promise<string> {
    if (!inTauri()) return "browser";
    try { return (await import("@tauri-apps/api/app")).getVersion(); } catch { return "unknown"; }
  }
  type Made = { text: string; file: string };
  async function make(): Promise<Made> {
    const base = { appVersion: await appVersion(), platform: navigator.platform || undefined, note };
    if (offline) {
      const d = await unitReportData(via, via === "wifi" ? address : undefined);
      const tree = new Tree(d.nodes);
      const info = { name: d.name, version: d.version };
      return { text: buildUnitReport({ ...base, tree, source: d.source, info, problems: d.problems, skipped: d.skipped }), file: reportFileName(tree, info) };
    }
    const tree = store.tree;
    if (!tree) throw new Error(t("prefs.report.none"));
    return { text: buildUnitReport({ ...base, tree, source: store.source }), file: reportFileName(tree) };
  }
  async function run<T>(f: () => Promise<T>): Promise<T | undefined> {
    working = true; status = offline ? t("prefs.report.working") : "";
    try { return await f(); }
    catch (e) { status = t("prefs.report.fail", { error: e instanceof Error ? e.message : String(e) }); }
    finally { working = false; }
  }
  async function copy() {
    await run(async () => { await navigator.clipboard.writeText((await make()).text); status = t("prefs.report.copied"); });
  }
  async function save() {
    await run(async () => {
      const m = await make();
      const where = await saveTextFile(m.file, m.text);
      status = where ? t("prefs.report.saved", { where }) : "";
    });
  }
</script>

<div class="rep" data-testid="unit-report">
  <p class="dim small first">{t("prefs.report.intro")}</p>
  {#if offline}
    <label class="small" for="unit-report-via">{t("prefs.report.over")}</label>
    <select id="unit-report-via" data-testid="unit-report-via" bind:value={via}>
      {#each choices as c (c)}<option value={c}>{sourceLabel(c)}</option>{/each}
    </select>
  {/if}
  <label class="small" for="unit-report-note">{t("prefs.report.noteLabel")}</label>
  <textarea id="unit-report-note" data-testid="unit-report-note" rows="2" maxlength="2000" placeholder={t("prefs.report.notePlaceholder")} bind:value={note}></textarea>
  <div class="btns">
    <button type="button" data-testid="unit-report-save" disabled={working || (!offline && !store.tree)} onclick={save}>{t("prefs.report.save")}</button>
    <button type="button" data-testid="unit-report-copy" disabled={working || (!offline && !store.tree)} onclick={copy}>{t("prefs.report.copy")}</button>
  </div>
  {#if status}<p class="dim small" role="status" data-testid="unit-report-status">{status}</p>{/if}
</div>

<style>
  .rep { padding: 8px 14px 12px; }
  .small { font-size: 12px; margin: 6px 0 0; display: block; }
  .first { margin-top: 0; }
  select { margin-top: 4px; min-height: var(--size-touch); padding: 0 10px; border-radius: var(--radius-control); background: var(--fill); color: inherit; font: inherit; }
  textarea { width: 100%; box-sizing: border-box; margin-top: 4px; padding: 8px; border-radius: var(--radius-control); background: var(--fill); color: inherit; font: inherit; resize: vertical; }
  .btns { display: flex; gap: 10px; flex-wrap: wrap; margin: 8px 0; }
  button { min-height: var(--size-touch); padding: 0 18px; border-radius: var(--radius-control); background: var(--fill); }
</style>
