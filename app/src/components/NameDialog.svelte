<script lang="ts">
  import { store } from "../lib/store.svelte";
  import { presetLabel } from "../lib/model";
  const d = $derived(store.nameDialog);
  let value = $state("");
  let box = $state<HTMLDivElement>();
  $effect(() => {
    if (d) {
      value = d.value;
      queueMicrotask(() => box?.querySelector<HTMLInputElement>("input")?.select());
    }
  });
  const label = $derived(d ? presetLabel(d.slot, store.footswitches) : "");
  const ok = $derived(value.trim().length >= 1 && value.trim().length <= 32);
  function key(e: KeyboardEvent) {
    if (e.key === "Escape") { e.preventDefault(); store.cancelStore(); }
    else if (e.key === "Enter" && ok) { e.preventDefault(); void store.confirmStore(value); }
  }
</script>

{#if d}
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div class="scrim" onkeydown={key} data-testid="name-scrim">
    <div class="dlg" bind:this={box} role="dialog" aria-modal="true" aria-labelledby="nd-title" data-testid="name-dialog">
      <div id="nd-title" class="title">{d.copyOf ? `Save “${d.copyOf}” as…` : `New preset in slot ${label}`}</div>
      <div class="body">{#if d.copyOf}Stores a copy of this sound (with any unsaved edits) in slot {label} and switches to it.{:else}Creates a blank preset in this slot (no effects except the fixed amp, delay and reverb, all at their defaults) and switches to it.{/if}</div>
      <label><span class="sr-only">Preset name</span><input type="text" maxlength="32" placeholder="Preset name" data-testid="name-input" bind:value /></label>
      <div class="btns">
        <button type="button" class="b primary" disabled={!ok} data-testid="name-ok" onclick={() => store.confirmStore(value)}>{d.copyOf ? "Save" : "Create"}</button>
        <button type="button" class="b" data-testid="name-cancel" onclick={() => store.cancelStore()}>Cancel</button>
      </div>
    </div>
  </div>
{/if}

<style>
  .scrim { position: fixed; inset: 0; background: rgba(0, 0, 0, 0.5); z-index: 20; display: grid; place-items: center; }
  .dlg { width: min(400px, 92vw); padding: 22px 22px 16px; border-radius: 14px; background: var(--color-surface); border: 1px solid var(--color-track); box-shadow: 0 20px 60px rgba(0, 0, 0, 0.65); }
  .title { font-size: 17px; font-weight: 600; }
  .body { margin: 8px 0 12px; color: var(--muted); line-height: 1.4; }
  input { width: 100%; height: var(--size-touch); padding: 0 12px; border-radius: 10px; border: 0; background: var(--fill); color: var(--color-text); font: inherit; }
  .btns { margin-top: 16px; display: flex; flex-direction: column; gap: 8px; }
  .b { height: var(--size-touch); border-radius: 10px; background: var(--fill); font-size: 15px; }
  .b.primary { background: var(--color-accent); color: var(--color-white); font-weight: 600; }
  .b:disabled { opacity: 0.4; }
</style>
