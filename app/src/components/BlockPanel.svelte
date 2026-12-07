<script lang="ts">
  import { store } from "../lib/store.svelte";
  import { blockParams, isBlockOn } from "../lib/model";
  import { blockName, effectiveBlock } from "../lib/blocks";
  import { blockView } from "../lib/views";
  import Param from "./Param.svelte";
  import Group from "./Group.svelte";
  import PowerSwitch from "./PowerSwitch.svelte";
  import Faceplate from "./Faceplate.svelte";
  import TemplateMenu from "./TemplateMenu.svelte";
  import { faceFor, facePaths } from "../lib/faceplates";
  import { globalEq } from "../lib/globalEq";
  import GlobalEq from "./GlobalEq.svelte";
  import EqBandActions from "./EqBandActions.svelte";
  import EqBandMenu from "./EqBandMenu.svelte";
  import { bandOf } from "../lib/eqBand";
  import { t } from "../lib/i18n.svelte";
  const sel = $derived(store.selected);
  /** Where this block's controls live: the Expression block shows only its active effect's folder. */
  const shown = $derived.by(() => { void store.rev; return store.tree && sel ? effectiveBlock(store.tree, sel) : null; });
  const root = $derived.by(() => { void store.rev; return store.tree && shown ? blockParams(store.tree, shown) : null; });
  const view = $derived.by(() => { void store.rev; return store.tree && sel ? blockView(store.tree, sel) : null; });
  const title = $derived.by(() => { void store.rev; return store.tree && sel ? blockName(store.tree, sel) : ""; });
  const on = $derived.by(() => { void store.rev; return store.tree && sel ? isBlockOn(store.tree, shown ?? sel) : null; });
  /** Faceplate style: the block drawn as an amp or pedal. What it draws is left out of the lists below. */
  const face = $derived.by(() => { void store.rev; return store.controlStyle === "faceplates" && store.tree && shown ? faceFor(store.tree, shown, title) : null; });
  /** The Master block also holds the Global EQ, drawn as a graph instead of generic dials. */
  const geq = $derived.by(() => { void store.rev; return store.tree && sel === "root\\app\\output" ? globalEq(store.tree) : null; });
  /** Dual Amp: the second amp's switch, model and pans, and its own plate (only while it is on). */
  const dual = $derived.by(() => { void store.rev; return face?.dual && store.tree ? { ...face.dual, on: isBlockOn(store.tree, face.dual.power) === true, model: face.dual.model ? store.tree.get(face.dual.model) : undefined, pans: face.dual.pans.flatMap((p) => store.tree!.get(p) ?? []) } : null; });
  const skip = $derived(face || geq ? new Set([...(face ? facePaths(face) : []), ...(geq?.paths ?? [])]) : undefined);
  /** A block with parametric bands (the Parametric EQ): its `eq_par` module, for the per-band resets. */
  const bands = $derived.by(() => {
    void store.rev;
    const base = shown ? `${shown}\\eq_par` : "";
    const tree = store.tree;
    if (!tree || !base) return [];
    const out: number[] = [];
    for (let i = 0; tree.get(`${base}\\band_${i}`); i++) out.push(i);
    return out.length ? out.map((i) => ({ base, index: i })) : [];
  });
  let menu = $state<{ x: number; y: number; base: string; index: number } | null>(null);
  /** Right-click (or the Menu key) on any control of a band opens that band's reset menu. */
  function bandMenu(e: MouseEvent) {
    const path = (e.target as Element).closest<HTMLElement>("[data-path]")?.dataset.path;
    const b = path ? bandOf(path) : null;
    if (!b) return;
    e.preventDefault();
    const keyboard = e.clientX === 0 && e.clientY === 0;
    const r = (e.target as Element).getBoundingClientRect();
    menu = { x: Math.min(keyboard ? r.left : e.clientX, window.innerWidth - 220), y: Math.min(keyboard ? r.bottom : e.clientY, window.innerHeight - 120), ...b };
  }
  const sections = $derived(view?.map((s) => ({ ...s, params: s.params.filter((vp) => !skip?.has(vp.node.path)) })).filter((s) => s.params.length));
</script>

<section class="panel" aria-label={t("editor.panel.label")}>
  {#if root && sel}
    <div class="title">
      {#if on !== null}<PowerSwitch path={shown ?? sel} on={on === true} name={title} />{/if}
      <h2 data-testid="block-title">{title}</h2>
      <TemplateMenu path={sel} />
    </div>
    {#if face}<Faceplate {face} power={shown ?? sel} on={on === true} />{/if}
    {#if face && dual}
      <section class="dual" data-testid="dual-amp" aria-label="Dual Amp">
        <div class="dualhead">
          <PowerSwitch path={face.dual!.power} on={dual.on} name="Dual Amp" />
          <h3>Dual Amp</h3>
          {#if !dual.on}<span class="dim">{t("editor.panel.dualOff")}</span>{/if}
        </div>
        {#if dual.on}
          <div class="inset pans" data-testid="dual-pans">
            {#if dual.model}<Param node={dual.model} label={t("editor.panel.model2")} />{/if}
            {#each dual.pans as n (n.path)}<Param node={n} label={n.desc} />{/each}
          </div>
          {#if face.second}<Faceplate face={face.second} power={face.dual!.power} on={true} testid="faceplate-2" />{/if}
        {/if}
      </section>
    {/if}
    {#if geq}<GlobalEq eq={geq} />{/if}
    {#if bands.length && !geq}
      <section class="sec" data-testid="eq-bands" aria-label={t("editor.panel.bandResets")}>
        <h3>{t("editor.panel.bands")}</h3>
        <div class="inset bandrows">
          {#each bands as b (b.index)}
            <div class="bandrow"><span>{t("editor.panel.band", { n: b.index + 1 })}</span><EqBandActions base={b.base} index={b.index} /></div>
          {/each}
        </div>
      </section>
    {/if}
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div class="cols" oncontextmenu={bandMenu}>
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
    <p class="dim">{t("editor.panel.selectBlock")}</p>
  {/if}
</section>
<EqBandMenu bind:menu />

<style>
  .panel { flex: 1; overflow: auto; padding: 16px 28px; min-height: 0; display: flex; flex-direction: column; gap: 16px; }
  /* the power switch sits next to the name; the right side is kept clear for the expand and close buttons */
  .title { display: flex; align-items: center; gap: 14px; flex: none; padding-right: 100px; }
  h2 { margin: 0; font-size: 28px; font-weight: 700; letter-spacing: -0.02em; }
  .cols { display: block; }
  .bandrows { padding: 4px 14px; }
  .bandrow { display: flex; align-items: center; justify-content: space-between; gap: 10px; min-height: 40px; font-size: 13px; }
  .dual { display: flex; flex-direction: column; gap: 10px; }
  .dualhead { display: flex; align-items: center; gap: 10px; }
  .dualhead h3 { margin: 0; font-size: 15px; color: var(--color-text, inherit); }
  .dim { color: var(--muted); font-size: 12px; }
  .pans { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); }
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
