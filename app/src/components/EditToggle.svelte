<script lang="ts">
  import { t } from "../lib/i18n.svelte";
  import { store } from "../lib/store.svelte";
</script>

<button
  type="button"
  class="lock"
  class:on={store.editing}
  aria-pressed={store.editing}
  aria-label={store.editing ? t("editor.ctl.editUnlocked") : t("editor.ctl.editLocked")}
  title={store.editing ? t("editor.ctl.editUnlockedTip") : t("editor.ctl.editLockedTip")}
  onclick={() => store.setEditing(!store.editing)}
  data-testid="edit-toggle"
>
  {#if store.editing}
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="11" width="14" height="9" rx="2.5"/><path d="M8 11V8a4 4 0 0 1 7.5-2"/></svg>
  {:else}
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="11" width="14" height="9" rx="2.5"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>
  {/if}
</button>

<style>
  .lock { width: var(--size-touch); height: var(--size-touch); display: grid; place-items: center; border: 0; border-radius: var(--radius-control); background: transparent; color: var(--color-text-secondary); cursor: pointer; }
  .lock.on { color: var(--color-warning); background: var(--fill); }
</style>
