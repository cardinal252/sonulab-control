<script lang="ts">
  import { store } from "../lib/store.svelte";
  import { paletteItems, filterItems, type PaletteGroup } from "../lib/palette";
  import { t } from "../lib/i18n.svelte";

  let { open = $bindable(false) }: { open?: boolean } = $props();
  let query = $state("");
  let at = $state(0);
  let input = $state<HTMLInputElement>();
  const items = $derived.by(() => { void store.rev; return open ? filterItems(paletteItems(), query) : []; });
  const heading: Record<PaletteGroup, "chrome.palette.g.actions" | "chrome.palette.g.blocks" | "chrome.palette.g.presets"> = { actions: "chrome.palette.g.actions", blocks: "chrome.palette.g.blocks", presets: "chrome.palette.g.presets" };

  $effect(() => { if (open) { query = ""; at = 0; queueMicrotask(() => input?.focus()); } });
  $effect(() => { void query; at = 0; });

  function run(i: number) {
    const it = items[i];
    if (!it || it.disabled) return;
    open = false;
    it.run();
  }
  function key(e: KeyboardEvent) {
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); open = false; }
    else if (e.key === "ArrowDown") { e.preventDefault(); at = Math.min(items.length - 1, at + 1); }
    else if (e.key === "ArrowUp") { e.preventDefault(); at = Math.max(0, at - 1); }
    else if (e.key === "Enter") { e.preventDefault(); run(at); }
  }
  $effect(() => { if (open) document.querySelector(`[data-testid="palette-item-${at}"]`)?.scrollIntoView?.({ block: "nearest" }); });
</script>

{#if open}
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
  <div class="scrim" data-testid="palette-scrim" onclick={(e) => { if (e.target === e.currentTarget) open = false; }}>
    <div class="box" tabindex="-1" role="dialog" aria-modal="true" aria-label={t("chrome.palette.title")} data-testid="palette" onkeydown={key}>
      <input bind:this={input} bind:value={query} type="text" role="combobox" aria-expanded="true" aria-controls="palette-list" aria-activedescendant={items.length ? `palette-opt-${at}` : undefined}
        placeholder={t("chrome.palette.placeholder")} aria-label={t("chrome.palette.placeholder")} autocomplete="off" spellcheck="false" data-testid="palette-input" />
      <ul id="palette-list" role="listbox">
        {#each items as it, i (it.id)}
          {#if i === 0 || items[i - 1].group !== it.group}<li class="head" role="presentation">{t(heading[it.group])}</li>{/if}
          <li id="palette-opt-{i}" role="option" aria-selected={i === at} aria-disabled={!!it.disabled} class:on={i === at} class:dim={!!it.disabled} data-testid="palette-item-{i}">
            <button type="button" tabindex="-1" onclick={() => run(i)} onmousemove={() => (at = i)}>
              <span class="lbl">{it.label}</span>
              {#if it.disabled}<small class="why">{it.disabled}</small>{:else if it.hint}<small>{it.hint}</small>{/if}
            </button>
          </li>
        {/each}
        {#if !items.length}<li class="none" role="presentation">{t("chrome.palette.empty")}</li>{/if}
      </ul>
    </div>
  </div>
{/if}

<style>
  .scrim { position: fixed; inset: 0; background: rgba(0, 0, 0, 0.5); z-index: 30; display: flex; justify-content: center; align-items: flex-start; padding-top: 12vh; }
  .box { width: min(560px, 94vw); max-height: 70vh; display: flex; flex-direction: column; border-radius: 14px; background: var(--color-surface); border: 1px solid var(--color-track); box-shadow: 0 20px 60px rgba(0, 0, 0, 0.65); overflow: hidden; }
  input { height: 52px; padding: 0 18px; border: 0; border-bottom: 1px solid var(--color-separator); background: transparent; color: var(--color-text); font: inherit; font-size: 16px; }
  ul { list-style: none; margin: 0; padding: 6px; overflow: auto; }
  .head { padding: 8px 12px 4px; font-size: 11px; font-weight: 600; color: var(--muted); }
  .none { padding: 16px; color: var(--muted); text-align: center; }
  li button { width: 100%; min-height: var(--size-touch); display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 0 12px; border-radius: 10px; text-align: left; background: transparent; color: var(--color-text); font: inherit; }
  li.on button { background: var(--fill); }
  li.dim .lbl { color: var(--color-text-tertiary); }
  small { color: var(--muted); font-size: 12px; }
  .why { text-align: right; }
</style>
