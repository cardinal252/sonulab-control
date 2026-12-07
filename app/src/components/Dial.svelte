<script lang="ts">
  import { store } from "../lib/store.svelte";
  import ValueEdit from "./ValueEdit.svelte";
  import { formatFloat, isEditable, sliderPos, valueFromPos, type Node } from "../lib/model";
  let { node, label }: { node: Node; label?: string } = $props();
  const pos = $derived.by(() => { void store.rev; return sliderPos(node); });
  const text = $derived.by(() => { void store.rev; return formatFloat(node); });
  const live = $derived(store.editing && isEditable(node));
  const set = (p: number) => store.setValue(node.path, valueFromPos(node, Math.min(1, Math.max(0, p))));
  let drag: { y: number; p: number } | null = null;

  function onKey(e: KeyboardEvent) {
    if (!live) return;
    const step = e.shiftKey ? 0.1 : 0.01;
    const map: Record<string, number | undefined> = { ArrowRight: pos + step, ArrowUp: pos + step, ArrowLeft: pos - step, ArrowDown: pos - step, PageUp: pos + 0.1, PageDown: pos - 0.1, Home: 0, End: 1 };
    const next = map[e.key];
    if (next !== undefined) { e.preventDefault(); set(next); }
  }
  function down(e: PointerEvent) {
    if (!live) return;
    drag = { y: e.clientY, p: pos };
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
  }
  function move(e: PointerEvent) { if (drag) set(drag.p + (drag.y - e.clientY) / 160); }
  const up = () => { drag = null; };
</script>

<div class="dial">
  <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
  <svg width="72" height="72" viewBox="0 0 84 84" role="slider" tabindex={live ? 0 : -1} aria-label={label ?? node.desc}
    aria-valuemin={0} aria-valuemax={1} aria-valuenow={Number(pos.toFixed(3))} aria-valuetext={text} aria-disabled={!live}
    data-testid="dial" onkeydown={onKey} onpointerdown={down} onpointermove={move} onpointerup={up} onpointercancel={up}>
    <circle cx="42" cy="42" r="32" fill="none" stroke="var(--color-track)" stroke-width="6" stroke-linecap="round" stroke-dasharray="150.8 201.1" transform="rotate(135 42 42)" />
    <circle cx="42" cy="42" r="32" fill="none" stroke="var(--color-accent)" stroke-width="6" stroke-linecap="round" stroke-dasharray="{(150.8 * pos).toFixed(1)} 201.1" transform="rotate(135 42 42)" />
    <circle cx="42" cy="42" r="21" fill="var(--color-separator)" />
    <line x1="42" y1="42" x2="42" y2="28" stroke="var(--color-white)" stroke-width="3" stroke-linecap="round" transform="rotate({Math.round(-135 + 270 * pos)} 42 42)" />
  </svg>
  <span class="v"><ValueEdit {node} label={label ?? node.desc} testid="dial-value" {text} /></span>
  <span class="l">{label ?? node.desc}</span>
</div>

<style>
  .dial { display: flex; flex-direction: column; align-items: center; gap: 2px; padding: 12px 0 10px; }
  svg { touch-action: none; border-radius: 50%; }
  .v { font-variant-numeric: tabular-nums; }
  .l { font-size: 11px; color: var(--muted); }
</style>
