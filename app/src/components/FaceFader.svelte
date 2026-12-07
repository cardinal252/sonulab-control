<script lang="ts">
  // One band of a graphic EQ on a faceplate: a vertical fader. Drag the cap or the slot, arrow keys, Home/End;
  // display only while editing is off.
  import { store } from "../lib/store.svelte";
  import ValueEdit from "./ValueEdit.svelte";
  import { formatFloat, isEditable, sliderPos, valueFromPos, type Node } from "../lib/model";
  let { node, legend }: { node: Node; legend: string } = $props();
  const pos = $derived.by(() => { void store.rev; return sliderPos(node); });
  const text = $derived.by(() => { void store.rev; return formatFloat(node); });
  const short = $derived(text.replace(/\s*dB$/i, ""));
  const live = $derived(store.editing && isEditable(node));
  const set = (p: number) => store.setValue(node.path, valueFromPos(node, Math.min(1, Math.max(0, p))));
  let slot: HTMLElement | undefined = $state();
  let dragging = false;
  const fromPointer = (e: PointerEvent) => {
    const r = slot!.getBoundingClientRect();
    if (r.height > 0) set(1 - (e.clientY - r.top) / r.height);
  };
  function down(e: PointerEvent) {
    if (!live) return;
    dragging = true;
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
    fromPointer(e);
  }
  const move = (e: PointerEvent) => { if (dragging) fromPointer(e); };
  const up = () => { dragging = false; };
  function onKey(e: KeyboardEvent) {
    if (!live) return;
    const step = e.shiftKey ? 0.1 : 0.02;
    const map: Record<string, number | undefined> = { ArrowUp: pos + step, ArrowRight: pos + step, ArrowDown: pos - step, ArrowLeft: pos - step, PageUp: pos + 0.1, PageDown: pos - 0.1, Home: 0, End: 1 };
    const next = map[e.key];
    if (next !== undefined) { e.preventDefault(); set(next); }
  }
</script>

<div class="fader">
  <span class="val"><ValueEdit {node} label={node.desc} testid="face-fader-value" text={short} /></span>
  <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
  <div class="slot" bind:this={slot} role="slider" tabindex={live ? 0 : -1} aria-label={node.desc} aria-orientation="vertical" aria-valuemin={0} aria-valuemax={1}
    aria-valuenow={Number(pos.toFixed(3))} aria-valuetext={text} aria-disabled={!live} data-testid="face-fader" style="--p:{pos}"
    onkeydown={onKey} onpointerdown={down} onpointermove={move} onpointerup={up} onpointercancel={up}>
    <i class="rail"></i><i class="mid"></i><i class="cap"></i>
  </div>
  <span class="legend">{legend}</span>
</div>

<style>
  .fader { display: flex; flex-direction: column; align-items: center; gap: 6px; width: 38px; }
  .val { white-space: nowrap; font: 700 9px/1 "Helvetica Neue", Helvetica, Arial, sans-serif; min-height: 9px; }
  .legend { font: 700 9px/1 "Helvetica Neue", Helvetica, Arial, sans-serif; letter-spacing: .06em; }
  .slot { position: relative; width: 38px; height: 150px; cursor: ns-resize; touch-action: none; user-select: none; }
  .slot[aria-disabled="true"] { cursor: default; }
  .slot:focus-visible { outline: 3px solid color-mix(in srgb, var(--color-accent) 60%, transparent); outline-offset: 2px; border-radius: 4px; }
  .rail { position: absolute; left: 50%; top: 0; bottom: 0; width: 6px; margin-left: -3px; border-radius: 3px; background: linear-gradient(90deg, rgba(0,0,0,.7), rgba(0,0,0,.4)); box-shadow: 0 1px 0 rgba(255,255,255,.25); }
  .mid { position: absolute; left: 4px; right: 4px; top: 50%; height: 1px; background: currentColor; opacity: .45; }
  .cap { position: absolute; left: 50%; width: 30px; height: 18px; margin: -9px 0 0 -15px; top: calc((1 - var(--p)) * 100%); border-radius: 3px;
    background: linear-gradient(180deg, var(--amp-chromeHi), var(--amp-chrome) 50%, var(--amp-chromeLo)); box-shadow: 0 2px 3px rgba(0,0,0,.55), inset 0 0 0 1px rgba(0,0,0,.3); }
  .cap::after { content: ""; position: absolute; left: 3px; right: 3px; top: 50%; height: 2px; margin-top: -1px; background: #111; opacity: .75; }
</style>
