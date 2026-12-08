<script lang="ts">
  // Offers a newer app version while a pedal is connected (the connection screen has its own copy of this).
  import { updates } from "../lib/updates.svelte";
  import { t } from "../lib/i18n.svelte";
</script>

{#if updates.available && !updates.dismissed}
  <div class="update" data-testid="update-banner-main" role="status">
    <span class="nm"><strong>{updates.ready ? t("prefs.about.ready", { version: updates.available.version }) : t("prefs.about.newVersion", { version: updates.available.version })}</strong>
      {#if updates.status}<span class="err-text small">{updates.status}</span>{/if}</span>
    <span class="acts">
      {#if updates.ready}
        <button class="primary" data-testid="main-banner-install" disabled={updates.installing} onclick={() => updates.install()}>{updates.installing ? t("prefs.about.installing") : t("prefs.about.installRestart")}</button>
      {:else}
        <button class="primary" data-testid="main-banner-download" disabled={updates.downloading} aria-busy={updates.downloading} onclick={() => updates.download()}>{updates.downloading ? t("prefs.about.downloading") : t("prefs.about.download")}</button>
      {/if}
      <button data-testid="main-banner-later" disabled={updates.installing || updates.downloading} onclick={() => (updates.dismissed = true)}>{t("prefs.about.later")}</button>
    </span>
  </div>
{/if}

<style>
  .update { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; padding: 8px 12px; background: var(--fill); }
  .acts { display: flex; gap: 8px; }
  .err-text { color: var(--color-danger); }
  .nm { display: flex; flex-direction: column; min-width: 0; }
  button { min-height: 32px; padding: 0 14px; border-radius: var(--radius-control); background: var(--fill); }
</style>
