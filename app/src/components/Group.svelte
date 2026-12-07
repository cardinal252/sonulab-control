<script lang="ts">
  import { t } from "../lib/i18n.svelte";
  import type { ParamGroup } from "../lib/model";
  import { store } from "../lib/store.svelte";
  import Param from "./Param.svelte";
  import Group from "./Group.svelte";
  import FaderRow from "./FaderRow.svelte";
  let { group, top = false, skip }: { group: ParamGroup; top?: boolean; skip?: Set<string> } = $props();
  const dials = $derived(store.controlStyle !== "sliders"); // faceplates keep dials for everything they do not draw
  // Model pickers first. In a folder with its own switch (Dual amp), the model row only shows while it is on.
  const visible = $derived.by(() => {
    void store.rev;
    const off = !top && group.params.some((n) => n.name === "on_off" && n.value === "OFF");
    const list = group.params.filter((n) => !(off && n.type === "plist") && !skip?.has(n.path));
    return [...list.filter((n) => n.type === "plist"), ...list.filter((n) => n.type !== "plist")];
  });
  /** Module groups whose children are band_N floats (Graphic EQ) render as vertical faders. */
  const isBands = (g: ParamGroup) => g.node?.itemType === "module" && g.params.some((n) => /^band_\d+$/.test(n.name) && !skip?.has(n.path));
  const bandGroups = $derived(group.groups.filter(isBands));
  // a faceplate that draws the bands (graphic EQ) takes the whole band group with it
  const drawn = (g: ParamGroup) => g.node?.itemType === "module" && g.params.some((n) => /^band_\d+$/.test(n.name)) && !isBands(g);
  const otherGroups = $derived(group.groups.filter((g) => !isBands(g) && !drawn(g)));
  const floats = $derived(visible.filter((n) => n.type === "float"));
  const rest = $derived(visible.filter((n) => n.type !== "float"));
</script>

{#snippet list(nodes: ParamGroup["params"], heading: string)}
  {#if nodes.length}
    <section class="sec">
      {#if heading}<h3>{heading}</h3>{/if}
      <div class="inset" class:grid={dials && nodes[0].type === "float"}>
        {#each nodes as n (n.path)}<Param node={n} />{/each}
      </div>
    </section>
  {/if}
{/snippet}

{#each bandGroups as g (g.node?.path)}
  <FaderRow title={g.title} bands={g.params.filter((n) => /^band_\d+$/.test(n.name))} extras={g.params.filter((n) => !/^band_\d+$/.test(n.name) && n.type === "float")} />
{/each}
{#if dials}
  {@render list(rest, top ? (bandGroups.length ? t("editor.ctl.filters") : "") : group.title)}
  {@render list(floats, rest.length || top ? "" : group.title)}
{:else}
  {@render list(visible, top ? (bandGroups.length ? t("editor.ctl.filters") : "") : group.title)}
{/if}
{#each otherGroups as g (g.node?.path)}
  <div class="sub"><Group group={g} {skip} /></div>
{/each}

<style>
  .sec { break-inside: avoid; margin-bottom: 20px; }
  h3 { margin: 0 0 6px 14px; font-size: 11px; font-weight: 600; color: var(--muted); }
  .inset { background: var(--color-surface); border-radius: var(--radius-group); overflow: hidden; }
  .inset.grid { display: grid; grid-template-columns: repeat(4, 1fr); }
  /* a menu or switch among dials gets a whole row, not one dial-sized cell */
  .inset.grid > :global(.prow) { grid-column: 1 / -1; border-top: 1px solid var(--color-separator); }
  .sub { display: contents; }
  @media (max-width: 899px) { .inset.grid { grid-template-columns: repeat(2, 1fr); } }
</style>
