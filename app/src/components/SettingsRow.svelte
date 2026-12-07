<script lang="ts">
  import { store } from "../lib/store.svelte";
  import { formatFloat, type Node } from "../lib/model";
  import { isStatus, settingLabel, settingOption } from "../lib/settings";
  import Slider from "./Slider.svelte";
  import EnumControl from "./EnumControl.svelte";
  let { node }: { node: Node } = $props();
  const text = $derived.by(() => {
    void store.rev;
    if (node.type === "float") {
      const name = node.path.split("\\").pop();
      if (name === "_freq") return `${formatFloat(node)} Hz`;
      if (node.meta.dec === 0 && !node.meta.unit) return String(Math.round(Number(node.value)));
      return formatFloat(node);
    }
    const v = String(node.value ?? "");
    if (!v) return "–";
    const shown = settingOption(node, v);
    return shown === v ? v.charAt(0) + v.slice(1).toLowerCase() : shown;
  });
  const name = $derived.by(() => { void store.rev; return settingLabel(node, (n) => store.tree?.get(node.path.replace(/\\[^\\]*$/, "\\" + n))?.value); });
</script>

<div class="row" data-testid="setting" data-path={node.path}>
  <span class="lbl">{name}</span>
  {#if isStatus(node)}
    <span class="val" data-testid="status-value">{text}</span>
  {:else if node.type === "float"}
    <div class="ctl"><Slider {node} /></div>
    <span class="val">{text}</span>
  {:else}
    <EnumControl {node} label={name} />
  {/if}
</div>

<style>
  .row { min-height: 52px; padding: 0 14px; display: flex; align-items: center; gap: 12px; border-bottom: 1px solid var(--color-separator); }
  .row:last-child { border-bottom: 0; }
  .lbl { flex: 1; }
  .ctl { width: 240px; max-width: 45%; }
  .val { width: 64px; text-align: right; color: var(--muted); font-variant-numeric: tabular-nums; }
  .lbl + .val { flex: none; width: auto; }
</style>
