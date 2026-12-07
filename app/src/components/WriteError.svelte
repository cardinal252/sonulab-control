<script lang="ts">
  import { store } from "../lib/store.svelte";
  import { t } from "../lib/i18n.svelte";
</script>

{#if store.writeError}
  <div class="err" role="alert" data-testid="write-error">
    <span>{t("chrome.error.writeFailed", { error: store.writeError })}</span>
    <button type="button" onclick={() => store.dismissWriteError()} aria-label={t("chrome.error.dismiss")}>✕</button>
  </div>
{/if}
{#if store.notices.length}
  <div class="notes" data-testid="notices">
    {#each store.notices as n (n.id)}
      <div class="err note" role="status" data-testid="notice">
        <span>{n.text}</span>
        <button type="button" onclick={() => store.dismissNotice(n.id)} aria-label={t("chrome.error.dismissMessage")}>✕</button>
      </div>
    {/each}
  </div>
{/if}

<style>
  .err { position: fixed; bottom: 70px; left: 50%; transform: translateX(-50%); z-index: 10; display: flex; gap: 12px; align-items: center;
    padding: 9px 14px; border-radius: var(--radius-control); background: var(--color-surface); color: var(--color-danger); border: 1px solid var(--color-danger); max-width: 80vw; }
  /* Notices stack upwards from just above the error position, newest at the bottom. */
  .notes { position: fixed; bottom: 120px; left: 50%; transform: translateX(-50%); z-index: 10; display: flex; flex-direction: column; gap: 6px; align-items: center; max-width: 80vw; pointer-events: none; }
  .notes .err { position: static; transform: none; pointer-events: auto; }
  .err.note { color: var(--color-text); border-color: var(--color-track); }
  .err button { min-width: var(--size-touch); min-height: var(--size-touch); }
</style>
