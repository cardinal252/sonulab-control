<script lang="ts">
  // One drawn control on a faceplate: a knob, or (look "treadle") the wah pedal. Same behaviour as Dial:
  // drag up or down, arrow keys, Home/End; display only while editing is off.
  import { store } from "../lib/store.svelte";
  import ValueEdit from "./ValueEdit.svelte";
  import { formatFloat, isEditable, sliderPos, valueFromPos, type Node } from "../lib/model";
  type Look = "gold" | "gloss" | "dome" | "pedal" | "treadle";
  let { node, legend, look, nums = "none", wrap = 88, body = 60 }: {
    node: Node; legend: string; look: Look; nums?: "all" | "ends" | "ten" | "none"; wrap?: number; body?: number;
  } = $props();
  const pos = $derived.by(() => { void store.rev; return sliderPos(node); });
  const text = $derived.by(() => { void store.rev; return formatFloat(node); });
  const live = $derived(store.editing && isEditable(node));
  const angle = $derived(Math.round(-135 + 270 * pos));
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
  function move(e: PointerEvent) { if (drag) set(drag.p + (drag.y - e.clientY) / (look === "treadle" ? 120 : 160)); }
  const up = () => { drag = null; };

  const R = $derived(body / 2 + 7);
  const marks = $derived(Array.from({ length: 11 }, (_, j) => ({ a: -135 + 27 * j, long: j % 5 === 0 })));
  const numbers = $derived.by(() => {
    if (nums === "none") return [];
    const idx = nums === "all" ? [...Array(11).keys()] : nums === "ends" ? [0, 5, 10] : [...Array(10).keys()];
    return idx.map((j) => ({ t: nums === "ten" ? String(j + 1) : String(j), a: nums === "ten" ? -135 + (270 * j) / 9 : -135 + 27 * j }));
  });
</script>

<div class="col" class:treadle={look === "treadle"}>
  {#if look !== "treadle"}<span class="legend">{legend}</span>{/if}
  <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
  <div class="ctl {look}" role="slider" tabindex={live ? 0 : -1} aria-label={node.desc} aria-valuemin={0} aria-valuemax={1}
    aria-valuenow={Number(pos.toFixed(3))} aria-valuetext={text} aria-disabled={!live} data-testid={look === "treadle" ? "face-treadle" : "face-knob"}
    style="--wrap:{wrap}px;--body:{body}px;--r:{R}px;--a:{angle}deg;--p:{pos}"
    onkeydown={onKey} onpointerdown={down} onpointermove={move} onpointerup={up} onpointercancel={up}>
    {#if look === "treadle"}
      <span class="pos">{legend} {text}</span>
    {:else}
      {#each marks as m}<i class="mark" class:long={m.long} style="transform:rotate({m.a}deg)"></i>{/each}
      {#each numbers as n}<span class="num" style="--na:{n.a}deg">{n.t}</span>{/each}
      <div class="knob"><div class="cap"></div><i class="ptr"></i></div>
    {/if}
  </div>
  {#if look !== "treadle"}<span class="val"><ValueEdit {node} label={node.desc} testid="face-knob-value" {text} /></span>{/if}
</div>

<style>
  .col { display: flex; flex-direction: column; align-items: center; gap: 2px; }
  .col.treadle { align-self: stretch; flex: 1; }
  .legend { font: 800 11px/1 "Helvetica Neue", Helvetica, Arial, sans-serif; letter-spacing: 0.14em; color: var(--face-ink); white-space: nowrap; }
  .ctl { position: relative; width: var(--wrap); height: var(--wrap); border-radius: 50%; touch-action: none; cursor: ns-resize; }
  .ctl[aria-disabled="true"] { cursor: default; }
  .ctl:focus-visible { outline: 3px solid color-mix(in srgb, var(--color-accent) 60%, transparent); outline-offset: 2px; }
  .mark { position: absolute; left: 50%; top: 50%; width: 2px; height: 4px; margin: calc(var(--r) * -1) 0 0 -1px; transform-origin: 1px var(--r); background: var(--face-ink); border-radius: 1px; }
  .mark.long { height: 7px; }
  .num { position: absolute; left: 50%; top: 50%; width: 16px; height: 12px; margin: -6px 0 0 -8px; display: grid; place-items: center; font: 700 9px/1 "Helvetica Neue", Helvetica, Arial, sans-serif; color: var(--face-ink);
    transform: rotate(var(--na)) translateY(calc(var(--r) * -1 - 7px)) rotate(calc(var(--na) * -1)); }
  .knob { position: absolute; left: calc(50% - var(--body) / 2); top: calc(50% - var(--body) / 2); width: var(--body); height: var(--body); border-radius: 50%; transform: rotate(var(--a));
    background: repeating-conic-gradient(rgba(255,255,255,.07) 0 3deg, transparent 3deg 6deg), radial-gradient(circle at 36% 28%, var(--amp-plateHi), var(--amp-tolex) 58%, var(--amp-tolexLo));
    box-shadow: 0 6px 10px rgba(0,0,0,.55), inset 0 1px 0 rgba(255,255,255,.2), 0 0 0 1.5px var(--amp-tolexLo); }
  .cap { position: absolute; border-radius: 50%; inset: calc(var(--body) * .3); background: radial-gradient(circle at 38% 32%, var(--amp-chromeHi), var(--amp-chrome) 52%, var(--amp-chromeLo)); box-shadow: 0 1px 2px rgba(0,0,0,.6); }
  .ptr { position: absolute; left: 50%; top: 3px; width: 3px; height: calc(var(--body) * .2); margin-left: -1.5px; border-radius: 2px; background: var(--amp-cream); box-shadow: 0 0 0 .5px rgba(0,0,0,.5); }
  /* British: black knob with a gold cap; Cali: glossy black with a long pointer; American and pedals: black skirt, chrome dome. */
  .ctl.gold .cap { inset: calc(var(--body) * .23); background: radial-gradient(circle at 36% 30%, var(--amp-goldHi), var(--amp-gold) 55%, var(--amp-goldLo)); }
  .ctl.gold .ptr { top: 5px; height: calc(var(--body) * .27); }
  .ctl.gloss .knob { background: radial-gradient(circle at 36% 26%, var(--amp-plateHi), var(--amp-tolex) 58%, var(--amp-tolexLo)); }
  .ctl.gloss .cap { inset: calc(var(--body) * .15); background: radial-gradient(circle at 40% 32%, var(--amp-tolexHi), var(--amp-tolexLo)); box-shadow: inset 0 0 0 1px rgba(255,255,255,.12); }
  .ctl.gloss .ptr { top: 4px; height: calc(var(--body) * .37); }
  .val { margin-top: 0; padding: 3px 9px; border-radius: 9px; background: rgba(0,0,0,.78); color: var(--amp-cream); font: 600 11px/1 ui-monospace, Menlo, monospace; font-variant-numeric: tabular-nums; box-shadow: inset 0 1px 2px rgba(0,0,0,.8); }
  .treadle .ctl { width: 100%; height: 100%; border-radius: 8px; border: 6px solid var(--amp-chrome); box-sizing: border-box; display: flex; align-items: flex-end; justify-content: center; padding-bottom: 10px;
    background: repeating-linear-gradient(180deg, var(--amp-plateHi) 0 7px, var(--amp-tolexLo) 7px 11px); box-shadow: inset 0 0 12px #000, 0 2px 4px rgba(0,0,0,.5); }
  .pos { padding: 3px 9px; border-radius: 8px; background: rgba(0,0,0,.8); color: var(--amp-cream); font: 600 10px/1 ui-monospace, Menlo, monospace; font-variant-numeric: tabular-nums; }
</style>
