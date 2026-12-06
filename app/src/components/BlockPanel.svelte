<script lang="ts">
  import { store } from "../lib/store.svelte";
  import { blockParams, isBlockOn } from "../lib/model";
  import { blockName, effectiveBlock } from "../lib/blocks";
  import { blockView } from "../lib/views";
  import Param from "./Param.svelte";
  import Group from "./Group.svelte";
  import PowerSwitch from "./PowerSwitch.svelte";
  import Faceplate from "./Faceplate.svelte";
  import { faceFor, facePaths } from "../lib/faceplates";
  const sel = $derived(store.selected);
  /** Where this block's controls live: the Expression block shows only its active effect's folder. */
  const shown = $derived.by(() => { void store.rev; return store.tree && sel ? effectiveBlock(store.tree, sel) : null; });
  const root = $derived.by(() => { void store.rev; return store.tree && shown ? blockParams(store.tree, shown) : null; });
  const view = $derived.by(() => { void store.rev; return store.tree && sel ? blockView(store.tree, sel) : null; });
  const title = $derived.by(() => { void store.rev; return store.tree && sel ? blockName(store.tree, sel) : ""; });
  const on = $derived.by(() => { void store.rev; return store.tree && sel ? isBlockOn(store.tree, shown ?? sel) : null; });
  /** Faceplate style: the block drawn as an amp or pedal. What it draws is left out of the lists below. */
  const face = $derived.by(() => { void store.rev; return store.controlStyle === "faceplates" && store.tree && shown ? faceFor(store.tree, shown, title) : null; });
  const skip = $derived(face ? facePaths(face) : undefined);
  const sections = $derived(view?.map((s) => ({ ...s, params: s.params.filter((vp) => !skip?.has(vp.node.path)) })).filter((s) => s.params.length));
</script>

<section class="panel" aria-label="Block parameters">
  {#if root && sel}
    <div class="title">
      {#if on !== null}<PowerSwitch path={shown ?? sel} on={on === true} name={title} />{/if}
      <h2 data-testid="block-title">{title}</h2>
    </div>
    {#if face}<Faceplate {face} power={shown ?? sel} on={on === true} />{/if}
    <div class="cols">
      {#if sections}
        {#each sections as sec (sec.title)}
          <section class="sec">
            <h3>{sec.title}</h3>
            <div class="inset" class:grid={store.controlStyle !== "sliders"}>
              {#each sec.params as vp (vp.node.path)}<Param node={vp.node} label={vp.label} />{/each}
            </div>
          </section>
        {/each}
      {:else}<Group group={root} top {skip} />{/if}
    </div>
  {:else}
    <p class="dim">Select a block in the signal chain.</p>
  {/if}
</section>

<style>
  .panel { flex: 1; overflow: auto; padding: 16px 28px; min-height: 0; display: flex; flex-direction: column; gap: 16px; }
  /* the power switch sits next to the name; the right side is kept clear for the expand and close buttons */
  .title { display: flex; align-items: center; gap: 14px; flex: none; padding-right: 100px; }
  h2 { margin: 0; font-size: 28px; font-weight: 700; letter-spacing: -0.02em; }
  .cols { display: block; }
  .sec { break-inside: avoid; margin-bottom: 20px; }
  h3 { margin: 0 0 6px 14px; font-size: 11px; font-weight: 600; color: var(--muted); }
  .inset { background: var(--color-surface); border-radius: var(--radius-group); overflow: hidden; }
  .inset.grid { display: grid; grid-template-columns: repeat(4, 1fr); }
  /* a menu or switch among dials gets a whole row, not one dial-sized cell */
  .inset.grid > :global(.prow) { grid-column: 1 / -1; border-top: 1px solid var(--color-separator); }
  @media (max-width: 899px) { .inset.grid { grid-template-columns: repeat(2, 1fr); } }
  @media (min-width: 1200px) { .cols { column-count: 2; column-gap: 20px; } }
  /* with EQ faders: faders take the room, everything else is a narrow column on the right */
  @media (min-width: 900px) {
    .cols:has(:global([data-testid="fader-row"])) { column-count: auto; display: grid; grid-template-columns: minmax(0, 1fr) 280px; column-gap: 20px; align-content: start; grid-auto-flow: row dense; }
    .cols:has(:global([data-testid="fader-row"])) > :global(*) { grid-column: 2; }
    .cols:has(:global([data-testid="fader-row"])) > :global([data-testid="fader-row"]) { grid-column: 1; grid-row: 1 / span 20; }
  }
  @media (max-width: 899px) {
    .panel { padding: 12px 16px; }
    h2 { font-size: 24px; }
  }
</style>
