<script lang="ts">
  import { store } from "../lib/store.svelte";
  import { presetLabel } from "../lib/model";
  import { t } from "../lib/i18n.svelte";
  const d = $derived(store.deleteDialog);
  let box = $state<HTMLDivElement>();
  $effect(() => {
    if (d) queueMicrotask(() => box?.querySelector<HTMLButtonElement>("[data-testid=delete-cancel]")?.focus());
  });
  const active = $derived(!!d && !!store.tree && store.tree.get("root\\app\\preset")?.value === d.name);
  function key(e: KeyboardEvent) {
    if (e.key === "Escape") { e.preventDefault(); store.cancelDelete(); return; }
    if (e.key === "Tab" && box) {
      const b = [...box.querySelectorAll<HTMLButtonElement>("button")];
      const i = b.indexOf(document.activeElement as HTMLButtonElement);
      e.preventDefault();
      b[(i + (e.shiftKey ? -1 : 1) + b.length) % b.length].focus();
    }
  }
</script>

{#if d}
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div class="scrim" onkeydown={key} data-testid="delete-scrim">
    <div class="dlg" bind:this={box} role="alertdialog" aria-modal="true" aria-labelledby="dd-title" aria-describedby="dd-body" data-testid="delete-dialog">
      <div id="dd-title" class="title">{t("chrome.delete.title", { name: d.name })}</div>
      <div id="dd-body" class="body">
        {t("chrome.delete.body", { slot: presetLabel(d.slot, store.footswitches) })}
        {#if active}<span class="note" data-testid="delete-active-note">{t("chrome.delete.activeNote")}</span>{/if}
      </div>
      <div class="btns">
        <button type="button" class="b danger" data-testid="delete-confirm" onclick={() => store.confirmDelete()}>{t("chrome.common.delete")}</button>
        <button type="button" class="b" data-testid="delete-cancel" onclick={() => store.cancelDelete()}>{t("chrome.common.cancel")}</button>
      </div>
    </div>
  </div>
{/if}

<style>
  .scrim { position: fixed; inset: 0; background: rgba(0, 0, 0, 0.5); z-index: 20; display: grid; place-items: center; }
  .dlg { width: min(400px, 92vw); padding: 22px 22px 16px; border-radius: 14px; background: var(--color-surface); border: 1px solid var(--color-track); box-shadow: 0 20px 60px rgba(0, 0, 0, 0.65); }
  .title { font-size: 17px; font-weight: 600; }
  .body { margin-top: 8px; color: var(--muted); line-height: 1.4; }
  .note { display: block; margin-top: 6px; color: var(--color-warning); }
  .btns { margin-top: 18px; display: flex; flex-direction: column; gap: 8px; }
  .b { height: var(--size-touch); border-radius: 10px; background: var(--fill); font-size: 15px; }
  .b.danger { color: var(--color-danger); }
</style>
