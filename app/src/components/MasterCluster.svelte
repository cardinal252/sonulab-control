<script lang="ts">
  import { store } from "../lib/store.svelte";
  import { formatFloat } from "../lib/model";
  import { t } from "../lib/i18n.svelte";
  import Slider from "./Slider.svelte";
  import ValueEdit from "./ValueEdit.svelte";
  const vol = $derived(store.tree?.get("root\\app\\output\\vol"));
  const tempo = $derived(store.tree?.get("root\\app\\output\\tempo_bpm"));
  const vtext = $derived.by(() => { void store.rev; return vol ? formatFloat(vol) : "–"; });
  const ttext = $derived.by(() => { void store.rev; return tempo ? Number(tempo.value).toFixed(1) : "–"; });
</script>

<div class="master" role="group" aria-label={t("chrome.master.group")} data-testid="master">
  <span class="tag">{t("chrome.master.tag")}</span>
  {#if vol}
    <span class="lbl">{t("chrome.master.volume")}</span>
    <div class="ctl"><Slider node={vol} tone="neutral" label={t("chrome.bar.globalVolume")} /></div>
    <span class="val"><ValueEdit node={vol} label={t("chrome.bar.globalVolume")} testid="master-volume" text={vtext} /></span>
  {/if}
  {#if tempo}
    <span class="lbl">{t("chrome.bar.tempo")}</span><span class="val t"><ValueEdit node={tempo} label={t("chrome.bar.globalTempo")} testid="master-tempo" text={ttext} /></span>
    <button type="button" class="pill-btn" data-testid="tap" onclick={() => store.tapTempo()}>{t("chrome.bar.tap")}</button>
  {/if}
</div>

<style>
  .master { display: flex; align-items: center; gap: 10px; padding: 0 12px; height: var(--size-touch); border-radius: 10px; background: color-mix(in srgb, var(--fill) 67%, transparent); }
  .tag { font-size: 11px; font-weight: 600; color: var(--muted); }
  .lbl { font-size: 12px; color: var(--muted); }
  .ctl { width: 110px; }
  .val { width: 52px; font-size: 12px; font-variant-numeric: tabular-nums; }
  .val.t { width: auto; }
  .pill-btn { height: 32px; padding: 0 12px; }
</style>
