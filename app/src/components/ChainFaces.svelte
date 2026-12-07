<script lang="ts">
  // Faces view of the chain: each block drawn as its faceplate, in signal order, in a sideways-scrolling strip
  // (the centred plate snaps in). A chip rail above works as a minimap. Parallel blocks stack in one column, like the grid;
  // scroll down to reach them. Plates are drawn at 75 % with zoom buttons. Design: design/ChainScroll.dc.html.
  import { tick } from "svelte";
  import { store } from "../lib/store.svelte";
  import { chainSlots, isBlockOn } from "../lib/model";
  import { chainItems, parseChain } from "../lib/chain";
  import { blockCategory, blockName, effectiveBlock } from "../lib/blocks";
  import { faceFor } from "../lib/faceplates";
  import Faceplate from "./Faceplate.svelte";
  import PowerSwitch from "./PowerSwitch.svelte";
  import { t } from "../lib/i18n.svelte";

  interface Plate { slot: number; path: string; shown: string; name: string; on: boolean | null; cat: string; n: number }
  /** One column per chain item: a single block, or a parallel group stacked top to bottom. */
  const columns = $derived.by<Plate[][]>(() => {
    void store.rev;
    const tree = store.tree;
    const chain = tree && parseChain(tree);
    if (!tree || !chain) return [];
    const slots = chainSlots(tree);
    const out: Plate[][] = [];
    let n = 0;
    for (const it of chainItems(chain)) {
      const col: Plate[] = [];
      it.slots.forEach((i) => {
        const path = slots[i]?.path;
        if (!path) return;
        const shown = effectiveBlock(tree, path);
        col.push({ slot: i, path, shown, name: blockName(tree, path), on: isBlockOn(tree, shown), cat: blockCategory(path), n: ++n });
      });
      if (col.length) out.push(col);
    }
    return out;
  });
  const plates = $derived(columns.flat());
  const colOf = (path: string) => columns.findIndex((c) => c.some((p) => p.path === path));

  /**
   * Connection point of a stack: the middle of the line from its first to its last plate's centre (a lone plate's
   * own centre). Every stack is padded at the top so its connection point sits at the same height, the lowest of
   * them all (`--cy` on the strip, where the wires between columns run). Only what is above the connection point
   * counts, so something added below a plate (the Dual Amp's second plate) never moves it. The bus lines of a
   * parallel stack are sized to its plate centres the same way.
   */
  function link(node: HTMLElement, _key: unknown) {
    const tops = new WeakMap<HTMLElement, number>();
    const set = (el: HTMLElement, k: string, v: number) => { const t = `${Math.round(v * 10) / 10}px`; if (el.style.getPropertyValue(k) !== t) el.style.setProperty(k, t); };
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => measure());
    function measure() {
      const stacks = [...node.querySelectorAll<HTMLElement>(".stack")];
      const centre = (r: HTMLElement) => r.offsetTop + r.offsetHeight / 2;
      const found = stacks.map((st) => {
        ro?.observe(st);
        const rows = st.querySelectorAll<HTMLElement>(".row"), ct = tops.get(st) ?? 0;
        const y1 = centre(rows[0]) - ct, y2 = centre(rows[rows.length - 1]) - ct;
        return { st, y1, y2, mid: (y1 + y2) / 2 };
      });
      const cy = Math.max(0, ...found.map((f) => f.mid));
      set(node, "--cy", cy);
      for (const f of found) {
        const ct = cy - f.mid;
        tops.set(f.st, ct);
        set(f.st, "--ct", ct); set(f.st, "--y1", f.y1 + ct); set(f.st, "--y2", f.y2 + ct); set(f.st, "--mid", cy);
      }
    }
    ro?.observe(node);
    measure();
    const raf = requestAnimationFrame(measure); // once more after the first paint (fonts, images), so nothing settles later
    return { update: measure, destroy: () => { cancelAnimationFrame(raf); ro?.disconnect(); } };
  }

  // Zoom: plates are drawn at 75 % of their full size; the buttons (or ctrl + wheel) step through these.
  const STEPS = [0.5, 0.625, 0.75, 0.875, 1, 1.25];
  let zi = $state(2);
  const scale = $derived(STEPS[zi]);
  const zoom = (d: number) => { zi = Math.max(0, Math.min(STEPS.length - 1, zi + d)); };
  function onwheel(e: WheelEvent) { if (e.ctrlKey || e.metaKey) { e.preventDefault(); zoom(e.deltaY < 0 ? 1 : -1); } }
  const face = (p: Plate) => { void store.rev; return store.tree ? faceFor(store.tree, p.shown, p.name) : null; };

  /** An amp with a Dual Amp: its switch, and (while on) the second plate, stacked under the first like the editor. */
  const dual = (p: Plate) => { void store.rev; const f = face(p); return f?.dual && store.tree ? { power: f.dual.power, on: isBlockOn(store.tree, f.dual.power) === true, second: f.second ?? null } : null; };

  let strip: HTMLDivElement | undefined = $state();
  let cur = $state(0);
  const els = (): HTMLElement[] => (strip ? [...strip.querySelectorAll<HTMLElement>("[data-column]")] : []);
  function go(i: number, smooth = true) {
    const list = els();
    const n = Math.max(0, Math.min(list.length - 1, i));
    cur = n;
    list[n]?.scrollIntoView({ behavior: smooth && !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? "smooth" : "auto", inline: "center", block: "nearest" });
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  function onscroll() {
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (!strip) return;
      const r = strip.getBoundingClientRect(), mid = r.left + r.width / 2;
      let best = 0, d = Infinity;
      els().forEach((el, i) => { const b = el.getBoundingClientRect(), dd = Math.abs(b.left + b.width / 2 - mid); if (dd < d) { d = dd; best = i; } });
      cur = best;
    }, 80);
  }
  function onkey(e: KeyboardEvent) {
    if (e.target !== strip) return; // knobs inside a plate keep their own arrow keys
    if (e.key === "ArrowRight") { go(cur + 1); e.preventDefault(); }
    else if (e.key === "ArrowLeft") { go(cur - 1); e.preventDefault(); }
  }
  // Start on the selected block (or the first), and follow a selection made elsewhere.
  $effect(() => {
    const i = store.selected ? colOf(store.selected) : -1;
    void tick().then(() => go(i >= 0 ? i : Math.min(cur, columns.length - 1), false));
  });
</script>

<section class="faces" data-testid="chain-faces" aria-label={t("editor.faces.label")} style="--z: {scale}">
  <div class="top">
    <div class="rail" role="group" aria-label={t("editor.faces.rail")}>
      {#each plates as p (p.path)}
        <button type="button" class="chip" class:off={p.on === false} aria-current={colOf(p.path) === cur} style="--cat: var(--cat-{p.cat})" onclick={() => go(colOf(p.path))} data-testid="face-chip"><i></i><span>{p.name}</span></button>
      {/each}
    </div>
    <div class="zoom" role="group" aria-label={t("editor.faces.zoom")}>
      <button type="button" aria-label={t("editor.faces.zoomOut")} disabled={zi === 0} onclick={() => zoom(-1)} data-testid="zoom-out">−</button>
      <output aria-live="polite" data-testid="zoom-level">{Math.round(scale * 100)}%</output>
      <button type="button" aria-label={t("editor.faces.zoomIn")} disabled={zi === STEPS.length - 1} onclick={() => zoom(1)} data-testid="zoom-in">+</button>
    </div>
  </div>
  <div class="wrap">
    <button type="button" class="nav l" aria-label={t("editor.faces.prev")} disabled={cur <= 0} onclick={() => go(cur - 1)}>‹</button>
    <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
    <div class="strip" use:link={[scale, columns.map((c) => c.map((p) => p.path).join()).join("|")]} bind:this={strip} {onscroll} {onwheel} onkeydown={onkey} tabindex="0" role="group" aria-label={t("editor.faces.strip")} data-testid="face-strip">
      {#each columns as c, i (c[0].path)}
        <div class="slot" class:cur={i === cur} data-column={i}>
          {#if i > 0}<span class="wire" style="width: {40 - (columns[i - 1].length > 1 ? 20 : 0) - (c.length > 1 ? 20 : 0)}px" aria-hidden="true"></span>{/if}
          <div class="stack" class:parallel={c.length > 1} role={c.length > 1 ? "group" : undefined} aria-label={c.length > 1 ? t("editor.chain.parallelGroup", { names: c.map((p) => p.name).join(", ") }) : undefined}>
            {#if c.length > 1}<i class="bus in" aria-hidden="true"></i><i class="bus out" aria-hidden="true"></i><i class="bus l" aria-hidden="true"></i><i class="bus r" aria-hidden="true"></i>{/if}
            {#each c as p (p.path)}
              {@const f = face(p)}
              {@const d = dual(p)}
              <div class="col" data-plate={p.path}>
                <div class="row">
                {#if c.length > 1}<i class="stub" aria-hidden="true"></i>{/if}
                <div class="art" style="zoom: var(--z)">
                  {#if f}<Faceplate face={f} power={p.shown} on={p.on === true} />
                  {:else if p.cat === "ir"}
                    <div class="cab" data-testid="face-cab" role="img" aria-label={t("editor.faces.cab", { name: p.name })}>
                      <span class="gem" class:lit={p.on === true}></span>
                      <div class="baffle"><svg viewBox="0 0 200 200" width="200" height="200" aria-hidden="true"><circle cx="100" cy="100" r="92" fill="var(--amp-tolexLo)" stroke="var(--amp-chromeLo)" stroke-width="4" /><circle cx="100" cy="100" r="78" fill="var(--amp-plate)" stroke="var(--amp-plateHi)" stroke-width="6" /><circle cx="100" cy="100" r="58" fill="var(--amp-tolex)" stroke="var(--amp-plateHi)" stroke-width="2" /><circle cx="100" cy="100" r="36" fill="var(--amp-plateHi)" /><circle cx="100" cy="100" r="16" fill="var(--amp-tolexLo)" />{#each [0, 90, 180, 270] as a}<circle cx={100 + 85 * Math.cos(((a + 45) * Math.PI) / 180)} cy={100 + 85 * Math.sin(((a + 45) * Math.PI) / 180)} r="3.5" fill="var(--amp-chrome)" />{/each}</svg></div>
                    </div>
                  {:else}<div class="plain" style="--cat: var(--cat-{p.cat})"><strong>{p.name}</strong><small>{t("editor.faces.noDrawing")}</small></div>{/if}
                </div>
                {#if c.length > 1}<i class="stub" aria-hidden="true"></i>{/if}
                </div>
                <div class="cap">
                  <b>{p.n}. {p.name}</b>
                  <span class="state">{p.on === null ? "" : p.on ? t("editor.faces.on") : t("editor.faces.bypassed")}</span>
                  <button type="button" class="open" onclick={() => store.select(p.path)} data-testid="face-open">{t("editor.faces.open")}</button>
                </div>
                {#if d}
                  <div class="dual" data-testid="face-dual">
                    <div class="dualhead"><PowerSwitch path={d.power} on={d.on} name="Dual Amp" /><b>Dual Amp</b>{#if !d.on}<span>{t("editor.faces.off")}</span>{/if}</div>
                    {#if d.on && d.second}<div class="art" style="zoom: var(--z)"><Faceplate face={d.second} power={d.power} on={true} testid="faceplate-2" /></div>{/if}
                  </div>
                {/if}
              </div>
            {/each}
          </div>
        </div>
      {/each}
    </div>
    <button type="button" class="nav r" aria-label={t("editor.faces.next")} disabled={cur >= columns.length - 1} onclick={() => go(cur + 1)}>›</button>
  </div>
</section>

<style>
  .faces { flex: 1; min-height: 0; display: flex; flex-direction: column; gap: 8px; padding-top: 4px; }
  .top { display: flex; align-items: flex-start; gap: 12px; padding: 0 16px; flex: none; }
  .rail { display: flex; gap: 6px; flex: 1; min-width: 0; overflow-x: auto; padding-bottom: 6px; }
  .zoom { display: flex; align-items: center; gap: 2px; flex: none; }
  .zoom button { width: 44px; height: 44px; border-radius: 10px; background: var(--color-surface); border: 1px solid var(--color-separator); color: var(--color-text); font-size: 20px; }
  .zoom button:disabled { opacity: 0.3; }
  .zoom output { line-height: 44px; min-width: 48px; text-align: center; font-size: 12px; color: var(--color-text-secondary); font-variant-numeric: tabular-nums; }
  .chip { flex: 1 0 96px; min-width: 0; min-height: 44px; display: flex; align-items: center; gap: 8px; padding: 0 10px; border-radius: var(--radius-tile); background: var(--color-surface); border: 1px solid var(--color-separator); color: var(--color-text); font-size: 12px; }
  .chip i { width: 8px; height: 8px; border-radius: 50%; background: var(--cat); flex: none; }
  .chip span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .chip.off i { background: var(--color-track); }
  .chip.off span { color: var(--color-text-tertiary); }
  .chip[aria-current="true"] { border-color: var(--color-accent); }
  .wrap { position: relative; flex: 1; min-height: 0; display: flex; }
  .strip { flex: 1; display: flex; align-items: flex-start; overflow-x: auto; overflow-y: auto; scroll-snap-type: x mandatory; scrollbar-width: none; padding: 24px 0 16px; }
  .strip::-webkit-scrollbar { display: none; }
  .strip:focus-visible { outline: 2px solid var(--color-accent); outline-offset: -2px; }
  .slot { flex: none; display: flex; align-items: flex-start; scroll-snap-align: center; }
  .slot:first-child { margin-left: max(16px, calc(50% - 160px)); }
  .slot:last-child { margin-right: max(16px, calc(50% - 160px)); }
  .wire { width: 40px; height: 3px; flex: none; margin-top: calc(var(--cy, 0px) - 1.5px); background: var(--color-track); }
  .stack { position: relative; box-sizing: border-box; display: flex; flex-direction: column; align-items: center; gap: 20px; padding-top: var(--ct, 0px); }
  .stack.parallel { padding-inline: 20px; padding-block: calc(12px + var(--ct, 0px)) 12px; border-radius: 14px; border: 1px dashed var(--color-separator); }
  .row { display: flex; align-items: center; }
  .parallel .row { align-self: stretch; }
  /* each stub runs from the bus to its plate, however narrow the plate is */
  .stub { flex: 1 0 20px; height: 3px; background: var(--color-track); }
  /* the bus: one line each side joining every plate's stub, with the wire in and out of its middle */
  .bus { position: absolute; background: var(--color-track); }
  .bus.l, .bus.r { width: 3px; top: var(--y1, 0); height: calc(var(--y2, 0px) - var(--y1, 0px) + 3px); margin-top: -1.5px; }
  .bus.l { left: 20px; }
  .bus.r { right: 20px; }
  .bus.in, .bus.out { height: 3px; width: 40px; top: var(--mid, 50%); margin-top: -1.5px; }
  .bus.in { left: -20px; }
  .bus.out { right: -20px; }
  .col { display: flex; flex-direction: column; align-items: center; gap: 12px; opacity: 0.6; transition: opacity 0.2s; }
  .slot.cur .col { opacity: 1; }
  .cap { display: flex; flex-wrap: wrap; justify-content: center; gap: 4px 10px; align-items: center; font-size: 12px; color: var(--color-text-secondary); max-width: 300px; }
  /* "On" and "Bypassed" take the same room, so switching a block never changes its column's width */
  .state { display: inline-block; min-width: 8ch; text-align: center; }
  .cap b { color: var(--color-text); font-weight: 600; }
  .dual { display: flex; flex-direction: column; align-items: center; gap: 12px; }
  .dualhead { display: flex; align-items: center; gap: 10px; font-size: 12px; color: var(--color-text-secondary); }
  .dualhead b { color: var(--color-text); font-weight: 600; }
  .open { min-height: 32px; padding: 0 10px; border-radius: 8px; color: var(--color-accent); }
  /* the power lamp, a quarter bigger than in the editor */
  .faces :global(.rig .head .gem) { width: 15px; height: 15px; }
  .faces :global(.rig .lamp .gem) { width: 25px; height: 25px; }
  .cab { position: relative; width: 240px; height: 240px; box-sizing: border-box; padding: 20px; border-radius: 10px; display: grid; place-items: center; background: radial-gradient(rgba(255,255,255,.04) 1px, transparent 1.4px) 0 0 / 5px 5px, linear-gradient(180deg, var(--amp-tolexHi), var(--amp-tolex) 60%, var(--amp-tolexLo)); box-shadow: 0 14px 28px rgba(0,0,0,.55), inset 0 0 0 1px #000; }
  .cab .gem { position: absolute; top: 10px; left: 12px; width: 15px; height: 15px; border-radius: 50%; background: var(--color-track); }
  .cab .gem.lit { background: radial-gradient(circle at 38% 30%, var(--amp-jewelHi), var(--amp-jewel) 55%, var(--amp-tolexLo)); box-shadow: 0 0 12px 3px rgba(229,40,30,.55); }
  .baffle { display: grid; place-items: center; }
  .plain { width: 220px; height: 200px; border-radius: 12px; border: 2px solid var(--cat); background: var(--color-surface); display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 6px; }
  .plain small { color: var(--color-text-secondary); }
  .nav { position: absolute; top: 50%; margin-top: -22px; width: 44px; height: 44px; border-radius: 50%; background: var(--color-toolbar); border: 1px solid var(--color-separator); color: var(--color-text); font-size: 20px; z-index: 2; }
  .nav:disabled { opacity: 0.3; }
  .nav.l { left: 12px; }
  .nav.r { right: 12px; }
  @media (max-width: 760px) { .nav { display: none; } }
  @media (prefers-reduced-motion: reduce) { .col { transition: none; } }
</style>
