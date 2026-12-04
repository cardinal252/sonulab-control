<script lang="ts">
  import { store } from "../lib/store.svelte";
  import { formatFloat, isEditable, sliderPos, valueFromPos, type Node } from "../lib/model";
  let { node, tone = "accent", label }: { node: Node; tone?: "accent" | "neutral"; label?: string } = $props();
  const pos = $derived.by(() => { void store.rev; return sliderPos(node); });
  const text = $derived.by(() => { void store.rev; return formatFloat(node); });
  const live = $derived(store.editing && isEditable(node));
  const onInput = (e: Event) => store.setValue(node.path, valueFromPos(node, Number((e.currentTarget as HTMLInputElement).value)));
</script>

<input class="slider" class:neutral={tone === "neutral"} type="range" min="0" max="1" step="0.005" value={pos}
  style:--pct="{pos * 100}%" disabled={!live} oninput={onInput}
  aria-label={label ?? node.desc} aria-valuetext={text} data-testid="slider" />

<style>
  .slider { -webkit-appearance: none; appearance: none; width: 100%; height: var(--size-touch); margin: 0; background: transparent; --on: var(--color-accent); }
  .slider.neutral { --on: var(--color-text-secondary); }
  .slider::-webkit-slider-runnable-track { height: 4px; border-radius: 2px; background: linear-gradient(to right, var(--on) var(--pct), var(--color-track) var(--pct)); }
  .slider::-moz-range-track { height: 4px; border-radius: 2px; background: var(--color-track); }
  .slider::-moz-range-progress { height: 4px; border-radius: 2px; background: var(--on); }
  .slider::-webkit-slider-thumb { -webkit-appearance: none; width: 28px; height: 28px; margin-top: -12px; border-radius: 50%; background: var(--color-white); border: 0; box-shadow: 0 1px 4px rgba(0, 0, 0, 0.45); }
  .slider::-moz-range-thumb { width: 28px; height: 28px; border-radius: 50%; background: var(--color-white); border: 0; box-shadow: 0 1px 4px rgba(0, 0, 0, 0.45); }
  .slider:disabled { opacity: 1; }
</style>
