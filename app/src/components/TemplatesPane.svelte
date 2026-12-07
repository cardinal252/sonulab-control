<script lang="ts">
  // Library > Effects: the saved effect templates (rename, export, import, delete).
  import { store } from "../lib/store.svelte";
  import { librarySheet as sheet } from "../lib/librarysheet.svelte";
  import { parseTemplate } from "../lib/blockTemplate";
  import { t, tn } from "../lib/i18n.svelte";

  const day = (iso: string) => (iso ? iso.slice(0, 10) : "");
  let fileInput = $state<HTMLInputElement>();
  let confirm = $state<string | null>(null);

  async function readFile(e: Event & { currentTarget: HTMLInputElement }) {
    const files = [...(e.currentTarget.files ?? [])];
    e.currentTarget.value = "";
    sheet.error = "";
    let added = 0;
    for (const f of files) {
      try {
        if (f.size > 1_000_000) throw new Error(t("library.fileTooLarge", { name: f.name }));
        added += store.addTemplates([parseTemplate(await f.text())]);
      } catch (err) { sheet.error = `${f.name}: ${err instanceof Error ? err.message : String(err)}`; }
    }
    if (added) store.notice = tn("library.tpAdded", added);
    if (store.templateError) sheet.error = store.templateError;
  }
</script>

<div class="bar">
  <button type="button" class="pill-btn" data-testid="tp-import" onclick={() => fileInput?.click()}>{t("library.importFile")}</button>
  <input bind:this={fileInput} type="file" accept=".json,application/json" multiple hidden data-testid="tp-file" onchange={readFile} />
  <span class="grow"></span>
  <span class="muted small" data-testid="tp-count">{t("library.ofTotal", { n: store.templates.length, total: store.templateLimit })}</span>
</div>
<p class="muted small">{t("library.tpHelp")}</p>
<ul class="items" data-testid="tp-items">
  {#each store.templates as e (e.id)}
    <li data-testid="tp-item">
      <div class="head">
        <input class="nm" aria-label={t("library.tpNameOf", { name: e.template.name })} maxlength="32" value={e.template.name} data-testid="tp-name" onchange={(ev) => store.renameTemplate(e.id, ev.currentTarget.value)} />
        <span class="muted small">{tn("library.tpInfo", Object.keys(e.template.values).length, { label: e.template.label, day: day(e.added) })}</span>
      </div>
      <div class="acts">
        <button type="button" class="pill-btn" data-testid="tp-export" onclick={() => store.exportTemplate(e.template).catch((err) => (sheet.error = err instanceof Error ? err.message : String(err)))}>{t("library.export")}</button>
        {#if confirm === e.id}
          <button type="button" class="pill-btn danger" data-testid="tp-delete-yes" onclick={() => { store.deleteTemplate(e.id); confirm = null; }}>{t("library.delete")}</button>
          <button type="button" class="pill-btn" onclick={() => (confirm = null)}>{t("library.keep")}</button>
        {:else}
          <button type="button" class="pill-btn" data-testid="tp-delete" onclick={() => (confirm = e.id)}>{t("library.deleteDots")}</button>
        {/if}
      </div>
    </li>
  {:else}
    <li class="muted" data-testid="tp-empty">{t("library.tpEmpty")}</li>
  {/each}
</ul>

<style>
  .bar { display: flex; align-items: center; gap: 8px; }
  .grow { flex: 1; }
  .muted { color: var(--muted); }
  .small { font-size: 13px; }
  .items { list-style: none; margin: 8px 0 0; padding: 0; display: flex; flex-direction: column; gap: 8px; }
  li { padding: 10px 12px; border-radius: var(--radius-tile); background: var(--fill); display: flex; flex-direction: column; gap: 8px; }
  .head { display: flex; align-items: baseline; gap: 10px; flex-wrap: wrap; }
  .nm { height: 32px; padding: 0 8px; border-radius: 8px; border: 0; background: transparent; color: var(--color-text); font-weight: 600; font-size: 15px; min-width: 0; flex: 0 1 220px; }
  .nm:focus { background: var(--color-separator); }
  .acts { display: flex; gap: 8px; flex-wrap: wrap; }
  .danger { background: var(--color-danger, #e5484d); color: #fff; }
</style>
