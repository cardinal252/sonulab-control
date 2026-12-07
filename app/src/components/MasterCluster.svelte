<script lang="ts">
  import { store } from "../lib/store.svelte";
  import { formatFloat } from "../lib/model";
  import Slider from "./Slider.svelte";
  import ValueEdit from "./ValueEdit.svelte";
  const vol = $derived(store.tree?.get("root\\app\\output\\vol"));
  const tempo = $derived(store.tree?.get("root\\app\\output\\tempo_bpm"));
  const vtext = $derived.by(() => { void store.rev; return vol ? formatFloat(vol) : "–"; });
  const ttext = $derived.by(() => { void store.rev; return tempo ? Number(tempo.value).toFixed(1) : "–"; });
</script>

<div class="master" role="group" aria-label="Master controls" data-testid="master">
  <span class="tag">MASTER</span>
  {#if vol}
    <span class="lbl">Volume</span>
    <div class="ctl"><Slider node={vol} tone="neutral" label="Global volume" /></div>
    <span class="val"><ValueEdit node={vol} label="Global volume" testid="master-volume" text={vtext} /></span>
  {/if}
  {#if tempo}
    <span class="lbl">Tempo</span><span class="val t"><ValueEdit node={tempo} label="Global tempo" testid="master-tempo" text={ttext} /></span>
    <button type="button" class="pill-btn" data-testid="tap" onclick={() => store.tapTempo()}>Tap</button>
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
