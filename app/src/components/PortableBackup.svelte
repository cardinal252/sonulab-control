<script lang="ts">
  import { portable } from "../lib/portable.svelte";
  import { store } from "../lib/store.svelte";
  import type { SectionId } from "../lib/bundle";
  let file = $state<HTMLInputElement>();
  async function pick(e: Event & { currentTarget: HTMLInputElement }) {
    const f = e.currentTarget.files?.[0];
    e.currentTarget.value = "";
    if (f) await portable.load(f);
  }
  const res = $derived(portable.result);
  const b = $derived(portable.bundle);
  const none = $derived(!res || res.report.every((r) => !portable.chosen.includes(r.id) || r.add === 0));
  const problems = (id: SectionId) => b?.problems.find((p) => p.id === id)?.why;
  function key(e: KeyboardEvent) { if (e.key === "Escape") { e.preventDefault(); portable.close(); } }
</script>

<div class="act"><label class="inline"><input type="checkbox" bind:checked={portable.withPresets} data-testid="pb-presets" /> Include every pedal preset (reads the pedal)</label></div>
<div class="act"><button type="button" data-testid="pb-export" disabled={portable.busy || store.busy} onclick={() => portable.export()}>Save my whole setup…</button></div>
<div class="act"><button type="button" data-testid="pb-restore" disabled={portable.busy} onclick={() => file?.click()}>Restore a saved setup…</button></div>
<input bind:this={file} type="file" accept=".json,application/json" hidden data-testid="pb-file" onchange={pick} />
{#if portable.error}<div class="row err" role="alert" data-testid="pb-error">{portable.error}</div>{/if}

{#if b && res}
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div class="scrim" onkeydown={key} data-testid="pb-scrim">
    <div class="dlg" role="dialog" aria-modal="true" aria-labelledby="pb-t" data-testid="pb-dialog">
      <div id="pb-t" class="title">Restore “{portable.fileName}”</div>
      <p class="muted">From {b.device || "a pedal"}{b.firmware ? `, firmware ${b.firmware}` : ""}{b.created ? `, saved ${b.created.slice(0, 10)}` : ""}. This is a preview: <strong>nothing has been stored yet and nothing is written to the pedal.</strong> Whatever is here already is kept.</p>
      <ul class="secs">
        {#each res.report as r (r.id)}
          {@const m = b.manifest.sections.find((s) => s.id === r.id)}
          <li data-testid="pb-sec-{r.id}">
            <label class="inline"><input type="checkbox" checked={portable.chosen.includes(r.id)} disabled={r.inFile === 0 || !!problems(r.id)} onchange={() => portable.toggle(r.id)} /> <strong>{r.label}</strong></label>
            <div class="sum">
              {#if problems(r.id)}Could not be read.
              {:else if r.inFile === 0}{m && !m.included ? "Not in this file" : "None in this file"}{m?.detail && !m.included ? `: ${m.detail}` : ""}.
              {:else}{r.inFile} in the file{#if portable.chosen.includes(r.id)}: <span data-testid="pb-add-{r.id}">{r.add} to add</span>{r.skip ? `, ${r.skip} already here or not fitting` : ""}{/if}.{/if}
            </div>
            {#each portable.chosen.includes(r.id) || problems(r.id) ? r.warnings : [] as w, i (i)}<div class="warn">{w}</div>{/each}
          </li>
        {/each}
      </ul>
      <details>
        <summary>Not in this kind of file</summary>
        <ul class="miss">{#each b.manifest.notIncluded as o (o.what)}<li><strong>{o.what}:</strong> {o.why}</li>{/each}</ul>
      </details>
      <div class="btns">
        <button type="button" class="b primary" disabled={none} data-testid="pb-confirm" onclick={() => portable.restore()}>{none ? "Nothing new to restore" : "Restore these"}</button>
        <button type="button" class="b" data-testid="pb-cancel" onclick={() => portable.close()}>Cancel</button>
      </div>
    </div>
  </div>
{/if}

<style>
  .inline { display: flex; align-items: center; gap: 8px; }
  .err { color: var(--color-error, #ff6b6b); }
  .scrim { position: fixed; inset: 0; background: rgba(0, 0, 0, 0.5); z-index: 20; display: grid; place-items: center; }
  .dlg { width: min(520px, 94vw); max-height: 88vh; overflow: auto; padding: 22px 22px 16px; border-radius: 14px; background: var(--color-surface); border: 1px solid var(--color-track); box-shadow: 0 20px 60px rgba(0, 0, 0, 0.65); }
  .title { font-size: 17px; font-weight: 600; }
  .muted { color: var(--muted); line-height: 1.4; }
  .secs, .miss { list-style: none; margin: 8px 0; padding: 0; display: flex; flex-direction: column; gap: 10px; }
  .miss { gap: 6px; color: var(--muted); font-size: 13px; }
  .sum { color: var(--muted); font-size: 13px; margin-left: 26px; }
  .warn { margin: 2px 0 0 26px; font-size: 13px; color: var(--color-warning, #e5a93d); line-height: 1.35; }
  .btns { margin-top: 16px; display: flex; flex-direction: column; gap: 8px; }
  .b { height: var(--size-touch); border-radius: 10px; background: var(--fill); font-size: 15px; }
  .b.primary { background: var(--color-accent); color: var(--color-white); font-weight: 600; }
  .b:disabled { opacity: 0.4; }
</style>
