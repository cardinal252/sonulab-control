<script lang="ts">
  import { onMount } from "svelte";
  import { store } from "../lib/store.svelte";
  import { parseChain } from "../lib/chain";
  import { GENERIC_ICON, PICKER, availability, blockIcon, type PickerEntry } from "../lib/blocks";
  let { slot, onclose }: { slot: number; onclose: () => void } = $props();
  const avail = $derived.by(() => {
    void store.rev;
    const tree = store.tree;
    const placed = (tree && parseChain(tree)?.slots) || [];
    return PICKER.map((e) => ({ e, av: tree ? availability(tree, placed, e) : null }));
  });
  let dlg: HTMLDivElement;
  onMount(() => dlg.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus());
  async function pick(e: PickerEntry) {
    const target = slot; // the dialog (and its props) go away on close
    onclose();
    await store.addBlock(target, e);
  }
</script>

<svelte:window onkeydown={(e) => { if (e.key === "Escape") onclose(); }} />
<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="backdrop" onclick={onclose}></div>
<div class="dlg" role="dialog" aria-label="Add effect" bind:this={dlg}>
  <div class="h">Add effect to slot {slot + 1}</div>
  <div class="grid">
    {#each avail as { e, av } (e.label)}
      {@const used = !av?.enabled}
      <button type="button" class="opt" class:used disabled={used} onclick={() => pick(e)} data-testid="picker-item">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d={blockIcon(e.label) ?? GENERIC_ICON} /></svg>
        <span class="n">{e.label}</span>
        <span class="tag">{av?.badge ?? ""}</span>
      </button>
    {/each}
  </div>
</div>

<style>
  .backdrop { position: fixed; inset: 0; z-index: 20; }
  .dlg { position: fixed; z-index: 21; left: 50%; top: 18%; transform: translateX(-50%); width: min(380px, 94vw); max-height: 70vh; overflow: auto; padding: 12px; border-radius: 14px;
    background: color-mix(in srgb, var(--color-separator) 95%, transparent); border: 1px solid var(--color-track); box-shadow: 0 14px 40px rgba(0, 0, 0, 0.6); }
  .h { font-size: 13px; font-weight: 600; margin: 0 2px 8px; }
  .grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; }
  .opt { min-height: 64px; border-radius: var(--radius-tile); background: var(--fill); display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 4px; padding: 4px; }
  .opt.used { color: var(--color-text-tertiary); }
  .n { font-size: 11px; text-align: center; }
  .tag { font-size: 9px; color: var(--muted); height: 10px; }
</style>
