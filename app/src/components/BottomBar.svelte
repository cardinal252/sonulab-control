<script lang="ts">
  import { store } from "../lib/store.svelte";
  import { viewport } from "../lib/viewport.svelte";
  import { formatFloat } from "../lib/model";
  import { sourceLabel } from "../lib/api";
  import Slider from "./Slider.svelte";
  import EditToggle from "./EditToggle.svelte";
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
  <span class="grow"></span>
  {#if store.source}
    <span class="src" data-testid="conn-icon" data-source={store.source} title={sourceLabel(store.source)} role="img" aria-label={`Connection: ${sourceLabel(store.source)}`}>
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        {#if store.source === "usb"}
          <circle cx="6" cy="14" r="2.5" /><path d="M8.5 14H20" /><path d="M10 14l3-6h4" /><path d="M13 14l3 5h3" /><path d="M17 6.5v3" /><rect x="19" y="17" width="3" height="3" />
        {:else if store.source === "ble"}
          <path d="M7 7l10 10-5 4V3l5 4L7 17" />
        {:else if store.source === "wifi"}
          <path d="M2 9a15 15 0 0 1 20 0" /><path d="M5.5 12.5a10 10 0 0 1 13 0" /><path d="M9 16a5 5 0 0 1 6 0" /><path d="M12 19.5h.01" />
        {:else}
          <rect x="3" y="5" width="18" height="12" rx="2" /><path d="M8 21h8M12 17v4" />
        {/if}
      </svg>
    </span>
  {/if}
  <div class="lock"><button type="button" class="pill-btn tuner" data-testid="tuner" onclick={() => store.openTuner()}>Tuner</button><EditToggle /></div>
</footer>

<style>
  footer { flex: none; min-height: var(--size-footer); display: flex; align-items: center; gap: 28px; padding: 0 28px; background: var(--color-toolbar); border-top: 1px solid var(--hairline); }
  .lvl { display: flex; align-items: center; gap: 12px; flex: 0 1 340px; min-width: 0; }
  .grow { flex: 1; }
  .lock { margin-left: auto; display: flex; align-items: center; gap: 8px; }
  .src { display: inline-flex; align-items: center; color: var(--muted); }
  .lbl { color: var(--muted); white-space: nowrap; }
  .ctl { flex: 1; min-width: 0; }
  .val { width: 56px; text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
  .tempo { display: flex; align-items: center; gap: 10px; }
  .val.t { width: auto; }
  @media (max-width: 1199px) { footer { gap: 16px; padding: 0 16px; } }
  @media (max-width: 899px) {
    footer { flex-direction: column; align-items: stretch; gap: 0; padding: 6px 16px; }
    .lvl { flex: none; }
    .grow { display: none; }
    .lock { align-self: flex-end; }
    .tempo { min-height: 36px; }
  }
  /* iPhone portrait: sliders keep a row each; tempo, connection icon and Tuner / lock share the last row */
  @media (max-width: 599px) {
    footer { flex-direction: row; flex-wrap: wrap; align-items: center; gap: 0 12px; padding: 4px 16px; padding-bottom: max(4px, env(safe-area-inset-bottom)); }
    .lvl { flex: 1 0 100%; gap: 8px; }
    .lvl .lbl { width: 92px; }
    .val { width: 64px; }
    .tempo { gap: 8px; min-height: 44px; }
  }
</style>
