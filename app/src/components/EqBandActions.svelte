<script lang="ts">
  // Two separate per-band actions for a parametric EQ: "Reset gain to 0 dB" (gain only) and "Reset band"
  // (that band's own fields back to their defaults). Plain buttons, so keyboard and touch users have them too.
  import { store } from "../lib/store.svelte";
  import { bandHasGain } from "../lib/eqBand";
  import { t } from "../lib/i18n.svelte";
  let { base, index }: { base: string; index: number } = $props();
  const gain = $derived.by(() => { void store.rev; return store.tree ? bandHasGain(store.tree, base, index) : false; });
</script>

<div class="acts" role="group" aria-label={t("editor.eq.bandResets", { n: index + 1 })} data-testid="eq-band-actions" data-band={index}>
  {#if gain}<button type="button" class="pill-btn" data-testid="eq-reset-gain" onclick={() => store.resetEqBand(base, index, "gain")}>{t("editor.eq.resetGain")}</button>{/if}
  <button type="button" class="pill-btn" data-testid="eq-reset-band" onclick={() => store.resetEqBand(base, index, "band")}>{t("editor.eq.resetBand")}</button>
</div>

<style>
  .acts { display: flex; gap: 6px; flex-wrap: wrap; }
  .pill-btn { color: var(--color-accent); min-height: 32px; }
</style>
