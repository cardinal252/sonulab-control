<script lang="ts">
  import { onMount } from "svelte";
  import { store } from "../lib/store.svelte";
  import { modelOptions, type Node } from "../lib/model";
  import { models } from "../lib/models.svelte";
  import { t } from "../lib/i18n.svelte";
  let { node }: { node: Node } = $props();
  const current = $derived.by(() => { void store.rev; return node.value == null || node.value === "" ? "–" : String(node.value); });
  const options = $derived.by(() => { void store.rev; return store.tree ? modelOptions(store.tree, node) : []; });
  let open = $state(false);
  let query = $state("");
  const shown = $derived(options.filter((o) => o.toLowerCase().includes(query.trim().toLowerCase())));
  let search = $state<HTMLInputElement>();
  $effect(() => { if (open) search?.focus(); });
  function close() { open = false; query = ""; }
  async function pick(name: string) {
    close();
    await store.selectModel(node.path, name);
  }
  onMount(() => () => { open = false; });
</script>

<svelte:window onkeydown={(e) => { if (open && e.key === "Escape") close(); }} />
<button type="button" class="row" aria-haspopup="listbox" aria-expanded={open} data-testid="model-row" disabled={!store.unconfirmedUi} title={store.unconfirmedUi ? undefined : t("library.mrTip")} onclick={() => { if (store.unconfirmedUi) open = true; }}>
  <span class="lbl">{node.desc}</span>
  <span class="cur" data-testid="model-current">{current}</span>
  {#if store.unconfirmedUi}<svg width="8" height="14" viewBox="0 0 8 14" fill="none" stroke="var(--color-text-tertiary)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M1 1l6 6-6 6" /></svg>{/if}
</button>
{#if open}
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
  <div class="backdrop" onclick={close}></div>
  <div class="pop" role="dialog" aria-label={t("library.mrList", { name: node.desc })}>
    <div class="h">{node.desc}</div>
    <input type="search" placeholder={t("library.mrSearch")} aria-label={t("library.mrSearch")} bind:value={query} bind:this={search} />
    <div class="list" role="listbox" aria-label={node.desc}>
      {#each shown as o (o)}
        <button type="button" role="option" aria-selected={o === node.value} class:sel={o === node.value} data-testid="model-option" onclick={() => pick(o)}>
          <span class="t">{o}</span>{#if o === node.value}<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-label={t("library.mrCurrent")}><path d="M5 13l4 4L19 7" /></svg>{/if}
        </button>
      {:else}
        <p class="none">{t("library.mrNone")}</p>
      {/each}
    </div>
    <button type="button" class="more" data-testid="model-browse" onclick={() => { close(); void models.show("tone3000"); }}>{t("library.mrBrowse")}</button>
  </div>
{/if}

<style>
  .row { width: 100%; min-height: 56px; padding: 0 14px; display: flex; align-items: center; gap: 12px; text-align: left; border-bottom: 1px solid var(--color-separator); }
  .lbl { width: 96px; flex: none; color: var(--muted); }
  .cur { flex: 1; font-weight: 600; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .backdrop { position: fixed; inset: 0; z-index: 20; }
  .pop { position: fixed; z-index: 21; left: 50%; top: 14%; transform: translateX(-50%); width: min(380px, 94vw); padding: 12px; border-radius: 14px;
    background: var(--color-separator); border: 1px solid var(--color-track); box-shadow: 0 14px 40px rgba(0, 0, 0, 0.6); }
  .h { font-size: 13px; font-weight: 600; margin: 0 2px 8px; }
  input { width: 100%; height: 36px; padding: 0 12px; border-radius: var(--radius-control); border: 0; background: var(--fill); color: var(--color-text); font: inherit; margin-bottom: 8px; }
  .list { max-height: 320px; overflow-y: auto; display: flex; flex-direction: column; }
  .list button { min-height: var(--size-touch); padding: 0 10px; border-radius: 6px; display: flex; align-items: center; justify-content: space-between; gap: 8px; text-align: left; }
  .list button.sel { background: var(--color-accent); color: var(--color-white); }
  .t { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .none { color: var(--muted); margin: 8px; }
  .more { width: 100%; min-height: var(--size-touch); margin-top: 8px; border-radius: 8px; background: var(--fill); font-weight: 600; }
</style>
