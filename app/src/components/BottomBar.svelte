<script lang="ts">
  import { store, TRANSPORT_LOOK_MS } from "../lib/store.svelte";
  import { viewport } from "../lib/viewport.svelte";
  import { formatFloat } from "../lib/model";
  import { availableSources } from "../lib/api";
  import { transportInfo, type TransportState } from "../lib/transports";
  import { onMount } from "svelte";
  import Slider from "./Slider.svelte";
  import ValueEdit from "./ValueEdit.svelte";
  import EditToggle from "./EditToggle.svelte";
  const volume = $derived(store.tree?.get("root\\app\\output\\vol"));
  const level = $derived(store.tree?.get("root\\app\\output\\pst\\level"));
  const gtempo = $derived(store.tree?.get("root\\app\\output\\tempo_bpm"));
  const ptempo = $derived(store.tree?.get("root\\app\\output\\pst\\tmp"));
  const fmt = (n: typeof volume) => { void store.rev; return n ? formatFloat(n) : "–"; };
  const bpm = (n: typeof volume) => { void store.rev; return n ? `${Number(n.value).toFixed(1)} BPM` : "–"; };
  /** Wide screens show the master controls in the title bar; here only preset-scoped ones remain. */
  const STATE_WORD: Record<TransportState, string> = { active: "in use", available: "available", unavailable: "not found", unsupported: "not supported", unknown: "not checked" };
  const infos = $derived(transportInfo(store.source, store.supportedSources, store.looked));
  // Look for the other transports now and again every so often; nothing switches unless one is clicked. Each look
  // listens on the network (and over Bluetooth) for a few seconds, so it is slow and skipped while the window is hidden.
  onMount(() => {
    void availableSources().then((s) => (store.supportedSources = s));
    void store.refreshTransports();
    const t = setInterval(() => { if (!document.hidden) void store.refreshTransports(); }, TRANSPORT_LOOK_MS);
    // Coming back to the window: look at once if the last look is stale.
    const back = () => { if (!document.hidden && Date.now() - store.lastLookAt > TRANSPORT_LOOK_MS) void store.refreshTransports(); };
    document.addEventListener("visibilitychange", back);
    return () => { clearInterval(t); document.removeEventListener("visibilitychange", back); };
  });
  const compact = $derived(!viewport.wide);
</script>

<footer data-testid="bottom-bar">
  {#if compact && volume}
    <div class="lvl"><span class="lbl">Global volume</span><div class="ctl"><Slider node={volume} tone="neutral" /></div><span class="val"><ValueEdit node={volume} label="Global volume" testid="global-volume" text={fmt(volume)} /></span></div>
  {/if}
  {#if level}
    <div class="lvl"><span class="lbl">Preset level</span><div class="ctl"><Slider node={level} tone="neutral" /></div><span class="val"><ValueEdit node={level} label="Preset level" testid="preset-level" text={fmt(level)} /></span></div>
  {/if}
  {#if compact && gtempo}
    <div class="tempo"><span class="lbl">Tempo</span><span class="val t"><ValueEdit node={gtempo} label="Global tempo" testid="tempo" text={bpm(gtempo)} /></span><button type="button" class="pill-btn" data-testid="tap" onclick={() => store.tapTempo()}>Tap</button></div>
  {:else if !compact && ptempo}
    <div class="tempo"><span class="lbl">Preset tempo</span><span class="val t"><ValueEdit node={ptempo} label="Preset tempo" testid="tempo" text={bpm(ptempo)} /></span></div>
  {/if}
  <span class="grow"></span>
  {#if store.source}
    <div class="src" role="group" aria-label="Connection" data-testid="conn-icon" data-source={store.source}>
      {#each infos as t (t.id)}
        <button type="button" class="tr {t.state}" data-testid={`transport-${t.id}`} data-state={t.state}
          aria-pressed={t.state === "active"} aria-busy={store.switching === t.id}
          aria-disabled={t.state === "unsupported" || t.state === "unavailable" || undefined}
          disabled={store.source === "sim" || t.state === "active" || t.state === "unsupported" || t.state === "unavailable" || store.switching !== null}
          title={`${t.label}: ${STATE_WORD[t.state]}. ${t.detail}`} aria-label={`${t.label}: ${STATE_WORD[t.state]}. ${t.detail}`}
          onclick={() => store.switchTo(t.id)}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            {#if t.id === "usb"}
              <circle cx="6" cy="14" r="2.5" /><path d="M8.5 14H20" /><path d="M10 14l3-6h4" /><path d="M13 14l3 5h3" /><path d="M17 6.5v3" /><rect x="19" y="17" width="3" height="3" />
            {:else if t.id === "ble"}
              <path d="M7 7l10 10-5 4V3l5 4L7 17" />
            {:else}
              <path d="M2 9a15 15 0 0 1 20 0" /><path d="M5.5 12.5a10 10 0 0 1 13 0" /><path d="M9 16a5 5 0 0 1 6 0" /><path d="M12 19.5h.01" />
            {/if}
          </svg>
          <span class="tn">{#if store.switching === t.id}Switching…{:else}{t.label}{/if}</span><span class="ts">{STATE_WORD[t.state]}</span>
        </button>
      {/each}
      {#if store.source === "sim"}<span class="demo" title="Demo (simulator)">Demo</span>{/if}
    </div>
  {/if}
  <div class="lock"><button type="button" class="pill-btn tuner" data-testid="tuner" onclick={() => store.openTuner()}>Tuner</button><EditToggle /></div>
</footer>

<style>
  footer { flex: none; min-height: var(--size-footer); display: flex; align-items: center; gap: 28px; padding: 0 28px; background: var(--color-toolbar); border-top: 1px solid var(--hairline); }
  .lvl { display: flex; align-items: center; gap: 12px; flex: 0 1 340px; min-width: 0; }
  .grow { flex: 1; }
  .lock { margin-left: auto; display: flex; align-items: center; gap: 8px; }
  .src { display: inline-flex; align-items: center; gap: 4px; color: var(--muted); }
  .tr { display: inline-flex; align-items: center; gap: 6px; min-height: 32px; padding: 0 10px; border-radius: 99px; border: 1px solid transparent; color: var(--muted); font-size: 12px; white-space: nowrap; }
  .tr .ts { font-size: 11px; opacity: 0.85; }
  .tr.active { background: var(--fill); color: var(--color-success); border-color: var(--color-success); font-weight: 600; }
  .tr.available { color: var(--color-accent); border-color: var(--color-accent); }
  .tr.unknown { border-style: dashed; border-color: var(--hairline); }
  .tr.unavailable, .tr.unsupported { opacity: 0.55; text-decoration: line-through; text-decoration-thickness: 1px; }
  .tr.unavailable .ts, .tr.unsupported .ts, .tr.active .ts { text-decoration: none; display: inline-block; }
  .tr:disabled { cursor: default; }
  .tr[aria-busy="true"] { opacity: 1; }
  .demo { font-size: 12px; padding: 2px 8px; border-radius: 99px; background: var(--fill); }
  @media (max-width: 899px) { .tr .ts { display: none; } .tr { padding: 0 8px; } }
  @media (max-width: 599px) { .tr .tn { display: none; } }
  .lbl { color: var(--muted); white-space: nowrap; }
  .ctl { flex: 1; min-width: 0; }
  .val { width: 56px; text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
  .tempo { display: flex; align-items: center; gap: 10px; }
  .val.t { width: auto; }
  /* Tablet width: the state words go (the title and label still carry them) and the level slider gives way, so the Tuner and the lock stay on screen. */
  @media (max-width: 1199px) { footer { gap: 16px; padding: 0 16px; } .tr .ts, .tr.active .ts, .tr.unavailable .ts, .tr.unsupported .ts { display: none; } .tr { padding: 0 8px; } .lvl { flex: 0 1 220px; } }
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
