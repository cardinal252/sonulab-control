<script lang="ts">
  import { store } from "../lib/store.svelte";
  import { viewport } from "../lib/viewport.svelte";
  import { formatFloat } from "../lib/model";
  import Slider from "./Slider.svelte";
  const volume = $derived(store.tree?.get("root\\app\\output\\vol"));
  const level = $derived(store.tree?.get("root\\app\\output\\pst\\level"));
  const gtempo = $derived(store.tree?.get("root\\app\\output\\tempo_bpm"));
  const ptempo = $derived(store.tree?.get("root\\app\\output\\pst\\tmp"));
  const fmt = (n: typeof volume) => { void store.rev; return n ? formatFloat(n) : "–"; };
  const bpm = (n: typeof volume) => { void store.rev; return n ? `${Number(n.value).toFixed(1)} BPM` : "–"; };
  /** Wide screens show the master controls in the title bar; here only preset-scoped ones remain. */
  const compact = $derived(!viewport.wide);
</script>

<footer data-testid="bottom-bar">
  {#if compact && volume}
    <div class="lvl"><span class="lbl">Global volume</span><div class="ctl"><Slider node={volume} tone="neutral" /></div><span class="val">{fmt(volume)}</span></div>
  {/if}
  {#if level}
    <div class="lvl"><span class="lbl">Preset level</span><div class="ctl"><Slider node={level} tone="neutral" /></div><span class="val">{fmt(level)}</span></div>
  {/if}
  {#if compact && gtempo}
    <div class="tempo"><span class="lbl">Tempo</span><span class="val t" data-testid="tempo">{bpm(gtempo)}</span><button type="button" class="pill-btn" data-testid="tap" onclick={() => store.tapTempo()}>Tap</button></div>
  {:else if !compact && ptempo}
    <div class="tempo"><span class="lbl">Preset tempo</span><span class="val t" data-testid="tempo">{bpm(ptempo)}</span></div>
  {/if}
</footer>

<style>
  footer { flex: none; min-height: var(--size-footer); display: flex; align-items: center; gap: 28px; padding: 0 28px; background: var(--color-toolbar); border-top: 1px solid var(--color-black); }
  .lvl { display: flex; align-items: center; gap: 12px; flex: 1; min-width: 0; }
  .lbl { color: var(--muted); white-space: nowrap; }
  .ctl { flex: 1; min-width: 0; }
  .val { width: 56px; text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
  .tempo { display: flex; align-items: center; gap: 10px; }
  .val.t { width: auto; }
  @media (max-width: 1199px) { footer { gap: 16px; padding: 0 16px; } }
  @media (max-width: 899px) {
    footer { flex-direction: column; align-items: stretch; gap: 0; padding: 6px 16px; }
    .lvl { flex: none; }
    .tempo { min-height: 36px; }
  }
</style>
