<script lang="ts">
  import { t } from "../lib/i18n.svelte";
  import { formatFloat, type Node } from "../lib/model";
  import { store } from "../lib/store.svelte";
  import Slider from "./Slider.svelte";
  import ValueEdit from "./ValueEdit.svelte";
  import Dial from "./Dial.svelte";
  import EnumControl from "./EnumControl.svelte";
  import ModelRow from "./ModelRow.svelte";
  let { node, label }: { node: Node; label?: string } = $props();
  const text = $derived.by(() => { void store.rev; return node.value == null || node.value === "" ? "–" : String(node.value); });
  const shown = $derived.by(() => { void store.rev; return formatFloat(node); });
  const dial = $derived(node.type === "float" && store.controlStyle !== "sliders");
</script>

{#if node.type === "plist"}
  <div data-testid="param" data-path={node.path}><ModelRow {node} /></div>
{:else if dial}
  <div class="cell" data-testid="param" data-path={node.path}><Dial {node} {label} /></div>
{:else}
  <div class="prow" data-testid="param" data-path={node.path}>
    <span class="lbl">{label ?? node.desc}</span>
    {#if node.type === "float"}
      <div class="ctl"><Slider {node} {label} /></div>
      <span class="val"><ValueEdit {node} label={label ?? node.desc} testid="param-value" text={shown} /></span>
    {:else if node.type === "enum"}
      <EnumControl {node} {label} />
    {:else if node.type === "action"}
      <button class="pill-btn" disabled>{text === "idle" ? t("editor.ctl.run") : text}</button>
    {:else}
      <span class="val flex">{text}</span>
    {/if}
  </div>
{/if}

<style>
  .prow { min-height: var(--size-row); padding: 0 14px; display: flex; align-items: center; gap: 16px; border-bottom: 1px solid var(--color-separator); }
  .prow:last-child { border-bottom: 0; }
  .lbl { width: 96px; flex: none; }
  .ctl { flex: 1; min-width: 0; }
  .val { width: 72px; flex: none; text-align: right; color: var(--muted); font-variant-numeric: tabular-nums; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .val.flex { flex: 1; width: auto; }
  @media (max-width: 899px) {
    .prow { flex-wrap: wrap; padding: 8px 14px; gap: 0 12px; }
    .lbl { flex: 1; width: auto; }
    .val { order: 2; width: auto; }
    .ctl, .prow > :global(.seg), .prow > :global(select) { order: 3; flex: 0 0 100%; }
  }
</style>
