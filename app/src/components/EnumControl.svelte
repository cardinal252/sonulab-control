<script lang="ts">
  import { store } from "../lib/store.svelte";
  import { isEditable, type Node } from "../lib/model";
  import Segmented from "./Segmented.svelte";
  import { settingOption } from "../lib/settings";
  import Switch from "./Switch.svelte";
  let { node, label }: { node: Node; label?: string } = $props();
  const options = $derived<string[]>(Array.isArray(node.meta.options) ? node.meta.options : []);
  const current = $derived.by(() => { void store.rev; return node.value; });
  const live = $derived(store.editing && isEditable(node));
  const pick = (o: string) => store.setValue(node.path, o);
  const isSwitch = $derived(options.length === 2 && options.includes("ON") && options.includes("OFF"));
</script>

{#if isSwitch}
  <Switch on={current === "ON"} label={label ?? node.desc} disabled={!live} onchange={(next) => pick(next ? "ON" : "OFF")} />
{:else if options.length >= 2 && options.length <= 3}
  <Segmented {options} text={(o) => settingOption(node, o)} value={current} label={label ?? node.desc} disabled={!live} onpick={pick} />
{:else if options.length > 3}
  <select aria-label={label ?? node.desc} value={String(current)} disabled={!live} onchange={(e) => pick(e.currentTarget.value)}>
    {#each options as o}<option value={o}>{settingOption(node, o)}</option>{/each}
  </select>
{:else}
  <span class="v">{current ?? "–"}</span>
{/if}

<style>
  select { flex: 0 0 auto; width: 96px; margin-left: auto; min-height: 30px; padding: 0 6px; border-radius: var(--radius-control); border: 0; background: var(--fill); color: inherit; font: inherit; }
  .v { flex: 1; text-align: right; color: var(--muted); }
</style>
