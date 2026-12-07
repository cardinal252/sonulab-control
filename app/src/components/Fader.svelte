<script lang="ts">
  import { store } from "../lib/store.svelte";
  import ValueEdit from "./ValueEdit.svelte";
  import { isEditable, sliderPos, valueFromPos, type Node } from "../lib/model";
  let { node, tone = "accent" }: { node: Node; tone?: "accent" | "neutral" } = $props();
  const H = 280;
  const min = $derived(Number(node.meta.min ?? 0));
  const max = $derived(Number(node.meta.max ?? 1));
  const live = $derived(store.editing && isEditable(node));
  const value = $derived.by(() => { void store.rev; return Number(node.value); });
  const pos = $derived.by(() => { void store.rev; return sliderPos(node); });
  /** Where 0 sits on the track (0..1 from the bottom). */
  const zero = $derived(sliderPos({ ...node, value: 0 }));
  const lo = $derived(Math.min(pos, zero));
  const hi = $derived(Math.max(pos, zero));
  const fmt = (v: number) => (v > 0 ? "+" : v < 0 ? "−" : "") + Math.abs(v).toFixed(1);
  const text = $derived(`${fmt(value)} ${node.meta.unit ?? ""}`.trim());
  const def = $derived(typeof node.meta.def === "number" ? node.meta.def : 0);
  let track: HTMLDivElement;
  let dragging = false;

  const set = (v: number) => store.setValue(node.path, Math.min(max, Math.max(min, Number(v.toFixed(2)))));
  const reset = () => { if (live) set(def); };
  function onKey(e: KeyboardEvent) {
    if (!live) return;
    const step = e.shiftKey ? 2 : 0.5;
    if (e.key === "ArrowUp" || e.key === "ArrowRight") set(value + step);
    else if (e.key === "ArrowDown" || e.key === "ArrowLeft") set(value - step);
    else if (e.key === "Home") reset();
    else if (e.key === "End") set(max);
    else return;
    e.preventDefault();
  }
  function fromPointer(e: PointerEvent) {
    const r = track.getBoundingClientRect();
    if (!r.height) return;
    const p = 1 - (e.clientY - r.top) / r.height;
    store.setValue(node.path, valueFromPos(node, p));
  }
  function down(e: PointerEvent) {
    if (!live) return;
    dragging = true;
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
    fromPointer(e);
  }
  const move = (e: PointerEvent) => { if (dragging) fromPointer(e); };
  const up = () => { dragging = false; };
</script>

<div class="fader" class:neutral={tone === "neutral"}>
  <span class="val" class:zero={value === 0}><ValueEdit {node} label={node.desc} testid="fader-value" text={fmt(value)} /></span>
  <div class="hit" role="slider" tabindex={live ? 0 : -1} aria-orientation="vertical" aria-label={node.desc} aria-valuemin={min} aria-valuemax={max}
    aria-valuenow={value} aria-valuetext={text} aria-disabled={!live} data-testid="fader" data-path={node.path}
    onkeydown={onKey} ondblclick={reset} onpointerdown={down} onpointermove={move} onpointerup={up} onpointercancel={up}>
    <div class="track" bind:this={track} style:height="{H}px">
      <div class="rail"></div>
      <div class="zero"></div>
      <div class="fill" style:bottom="{lo * 100}%" style:height="{(hi - lo) * 100}%"></div>
      <div class="thumb" style:bottom="calc({pos * 100}% - 14px)"></div>
    </div>
  </div>
  <span class="lbl">{node.desc}</span>
</div>

<style>
  .fader { display: flex; flex-direction: column; align-items: center; gap: 6px; width: var(--size-touch); flex: none; --on: var(--color-accent); }
  .fader.neutral { --on: var(--color-text-secondary); }
  .val { font-size: 12px; font-variant-numeric: tabular-nums; }
  .val.zero { color: var(--muted); }
  .hit { width: var(--size-touch); touch-action: none; cursor: ns-resize; border-radius: var(--radius-control); }
  .hit[aria-disabled="true"] { cursor: default; }
  .track { position: relative; width: 100%; }
  .rail { position: absolute; left: 20px; width: 4px; top: 0; bottom: 0; border-radius: 2px; background: var(--color-track); }
  .zero { position: absolute; left: 12px; width: 20px; height: 1px; bottom: 50%; background: var(--color-text-tertiary); }
  .fill { position: absolute; left: 20px; width: 4px; border-radius: 2px; background: var(--on); }
  .thumb { position: absolute; left: 8px; width: 28px; height: 28px; border-radius: 50%; background: var(--color-white); box-shadow: 0 1px 4px rgba(0, 0, 0, 0.45); }
  .lbl { font-size: 12px; color: var(--muted); }
</style>
