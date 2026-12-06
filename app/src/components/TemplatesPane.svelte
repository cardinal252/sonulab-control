<script lang="ts">
  // Library > Effects: the saved effect templates (rename, export, import, delete).
  import { store } from "../lib/store.svelte";
  import { librarySheet as sheet } from "../lib/librarysheet.svelte";
  import { parseTemplate } from "../lib/blockTemplate";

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
        if (f.size > 1_000_000) throw new Error(`${f.name} is too large.`);
        added += store.addTemplates([parseTemplate(await f.text())]);
      } catch (err) { sheet.error = `${f.name}: ${err instanceof Error ? err.message : String(err)}`; }
    }
    if (added) store.notice = `Added ${added} effect template${added === 1 ? "" : "s"}.`;
    if (store.templateError) sheet.error = store.templateError;
  }
</script>

<div class="bar">
  <button type="button" class="pill-btn" data-testid="tp-import" onclick={() => fileInput?.click()}>Import file…</button>
  <input bind:this={fileInput} type="file" accept=".json,application/json" multiple hidden data-testid="tp-file" onchange={readFile} />
  <span class="grow"></span>
  <span class="muted small" data-testid="tp-count">{store.templates.length} of {store.templateLimit}</span>
</div>
<p class="muted small">An effect template is the settings of one effect, such as a delay. Save one from an effect's Templates menu, then recall it onto the same kind of effect in any preset, or add it from Add effect. Kept on this computer.</p>
<ul class="items" data-testid="tp-items">
  {#each store.templates as e (e.id)}
    <li data-testid="tp-item">
      <div class="head">
        <input class="nm" aria-label="Name of template {e.template.name}" maxlength="32" value={e.template.name} data-testid="tp-name" onchange={(ev) => store.renameTemplate(e.id, ev.currentTarget.value)} />
        <span class="muted small">{e.template.label} · {Object.keys(e.template.values).length} settings · {day(e.added)}</span>
      </div>
      <div class="acts">
        <button type="button" class="pill-btn" data-testid="tp-export" onclick={() => store.exportTemplate(e.template).catch((err) => (sheet.error = err instanceof Error ? err.message : String(err)))}>Export…</button>
        {#if confirm === e.id}
          <button type="button" class="pill-btn danger" data-testid="tp-delete-yes" onclick={() => { store.deleteTemplate(e.id); confirm = null; }}>Delete</button>
          <button type="button" class="pill-btn" onclick={() => (confirm = null)}>Keep</button>
        {:else}
          <button type="button" class="pill-btn" data-testid="tp-delete" onclick={() => (confirm = e.id)}>Delete…</button>
        {/if}
      </div>
    </li>
  {:else}
    <li class="muted" data-testid="tp-empty">No effect templates yet.</li>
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
