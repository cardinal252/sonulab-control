<script lang="ts">
  import { store } from "../lib/store.svelte";
</script>

{#if store.writeError}
  <div class="err" role="alert" data-testid="write-error">
    <span>Write failed: {store.writeError}</span>
    <button type="button" onclick={() => store.dismissWriteError()} aria-label="Dismiss error">✕</button>
  </div>
{/if}
{#if store.notice}
  <div class="err note" role="status" data-testid="notice">
    <span>{store.notice}</span>
    <button type="button" onclick={() => store.dismissNotice()} aria-label="Dismiss message">✕</button>
  </div>
{/if}

<style>
  .err { position: fixed; bottom: 70px; left: 50%; transform: translateX(-50%); z-index: 10; display: flex; gap: 12px; align-items: center;
    padding: 9px 14px; border-radius: var(--radius-control); background: var(--color-surface); color: var(--color-danger); border: 1px solid var(--color-danger); max-width: 80vw; }
  .err.note { color: var(--color-text); border-color: var(--color-track); bottom: 120px; }
  .err button { min-width: var(--size-touch); min-height: var(--size-touch); }
</style>
