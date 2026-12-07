<script lang="ts">
  import { store } from "../lib/store.svelte";
  import { assignableParams, liveKnobs } from "../lib/live";
  import { t } from "../lib/i18n.svelte";
  const knobs = $derived.by(() => { void store.rev; return store.tree ? liveKnobs(store.tree) : []; });
  const params = $derived.by(() => { void store.rev; return store.tree ? assignableParams(store.tree) : []; });
  const canEdit = $derived(store.devMode && store.editing);
</script>

{#if knobs.length}
  <div data-testid="knob-assign" class="wrap">
    <h3>{t("prefs.knobs.title")}</h3>
    <div class="card">
      {#each knobs as k (k.n)}
        <div class="row" data-testid="knob-row">
          <span class="num">F{k.n}</span>
          <select aria-label={t("prefs.knobs.aria", { n: k.n })} data-testid="knob-select" disabled={!canEdit} value={k.assigned ? k.node?.path : ""}
            onchange={(e) => store.assignKnob(k.n, e.currentTarget.value)}>
            <option value="">{k.assigned ? t("prefs.knobs.default") : k.node ? t("prefs.knobs.defaultNamed", { block: k.block, param: k.node.desc }) : t("prefs.knobs.defaultNone")}</option>
            {#each params as p (p.path)}<option value={p.path}>{p.label}</option>{/each}
          </select>
        </div>
      {/each}
    </div>
    <p class="note" data-testid="knob-note">{store.devMode ? t("prefs.knobs.noteDev") : t("prefs.knobs.noteReadOnly")}</p>
  </div>
{/if}

<style>
  .wrap { display: contents; }
  h3 { margin: 0 0 6px 14px; font-size: 11px; font-weight: 600; color: var(--muted); }
  .card { background: var(--color-surface); border-radius: var(--radius-group); overflow: hidden; }
  .row { min-height: 44px; padding: 0 14px; display: flex; align-items: center; gap: 12px; border-bottom: 1px solid var(--color-separator); }
  .row:last-child { border-bottom: 0; }
  .num { width: 36px; flex: none; color: var(--muted); font-size: 13px; }
  select { flex: 1; min-width: 0; min-height: 36px; padding: 0 8px; border: 0; border-radius: var(--radius-control); background: var(--fill); color: inherit; font: inherit; }
  .note { margin: 6px 14px 0; font-size: 11px; color: var(--color-text-tertiary); }
</style>
