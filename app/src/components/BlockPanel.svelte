<script lang="ts">
  import { store } from "../lib/store.svelte";
  import { blockParams, isBlockOn } from "../lib/model";
  import { blockName, effectiveBlock } from "../lib/blocks";
  import { blockView } from "../lib/views";
  import Param from "./Param.svelte";
  import Group from "./Group.svelte";
  import PowerSwitch from "./PowerSwitch.svelte";
  import Segmented from "./Segmented.svelte";
  const sel = $derived(store.selected);
  /** Where this block's controls live: the Expression block shows only its active effect's folder. */
  const shown = $derived.by(() => { void store.rev; return store.tree && sel ? effectiveBlock(store.tree, sel) : null; });
  const root = $derived.by(() => { void store.rev; return store.tree && shown ? blockParams(store.tree, shown) : null; });
  const view = $derived.by(() => { void store.rev; return store.tree && sel ? blockView(store.tree, sel) : null; });
  const title = $derived.by(() => { void store.rev; return store.tree && sel ? blockName(store.tree, sel) : ""; });
  const on = $derived.by(() => { void store.rev; return store.tree && sel ? isBlockOn(store.tree, shown ?? sel) : null; });
</script>

<section class="panel" aria-label="Block parameters">
  {#if root && sel}
    <div class="title">
      <h2 data-testid="block-title">{title}</h2>
      <span class="spacer"></span>
      <div class="style-toggle">
        <Segmented options={["Sliders", "Dials"]} value={store.controlStyle === "dials" ? "Dials" : "Sliders"} label="Control style"
          onpick={(o) => store.setControlStyle(o === "Dials" ? "dials" : "sliders")} />
      </div>
      {#if on !== null}<PowerSwitch path={shown ?? sel} on={on === true} name={title} />{/if}
    </div>
    <div class="cols">
      {#if view}
        {#each view as sec (sec.title)}
          <section class="sec">
            <h3>{sec.title}</h3>
            <div class="inset" class:grid={store.controlStyle === "dials"}>
              {#each sec.params as vp (vp.node.path)}<Param node={vp.node} label={vp.label} />{/each}
            </div>
          </section>
        {/each}
      {:else}<Group group={root} top />{/if}
    </div>
  {:else}
    <p class="dim">Select a block in the signal chain.</p>
  {/if}
</section>

<style>
  .panel { flex: 1; overflow: auto; padding: 16px 28px; min-height: 0; display: flex; flex-direction: column; gap: 16px; }
  .title { display: flex; align-items: center; gap: 14px; flex: none; }
  h2 { margin: 0; font-size: 28px; font-weight: 700; letter-spacing: -0.02em; }
  .spacer { flex: 1; }
  .style-toggle { display: flex; width: 150px; }
  .cols { display: block; }
  .sec { break-inside: avoid; margin-bottom: 20px; }
  h3 { margin: 0 0 6px 14px; font-size: 11px; font-weight: 600; color: var(--muted); }
  .inset { background: var(--color-surface); border-radius: var(--radius-group); overflow: hidden; }
  .inset.grid { display: grid; grid-template-columns: repeat(4, 1fr); }
  @media (max-width: 899px) { .inset.grid { grid-template-columns: repeat(2, 1fr); } }
  @media (min-width: 1200px) { .cols { column-count: 2; column-gap: 20px; } }
  @media (max-width: 899px) {
    .panel { padding: 12px 16px; }
    h2 { font-size: 24px; }
  }
</style>
