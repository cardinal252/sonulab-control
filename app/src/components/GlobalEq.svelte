<script lang="ts">
  import { store } from "../lib/store.svelte";
  import { isEditable, formatFloat, type Node } from "../lib/model";
  import EqBandActions from "./EqBandActions.svelte";
  import EqBandMenu from "./EqBandMenu.svelte";
  import { GLOBAL_EQ_BANDS, bandDb, freqAt, freqPos, hasGain, slopeDb, type GlobalEq } from "../lib/globalEq";
  import PowerSwitch from "./PowerSwitch.svelte";
  import Param from "./Param.svelte";
  import Segmented from "./Segmented.svelte";
  import { t } from "../lib/i18n.svelte";
  let { eq }: { eq: GlobalEq } = $props();

  const W = 640, H = 240, PAD = { l: 38, r: 12, t: 14, b: 22 };
  const pw = W - PAD.l - PAD.r, ph = H - PAD.t - PAD.b;
  const first = $derived(eq.bands[0]);
  const gMin = $derived(Number(first.gain?.meta.min ?? -15)), gMax = $derived(Number(first.gain?.meta.max ?? 15));
  const fMin = $derived(Number(first.freq?.meta.min ?? 50)), fMax = $derived(Number(first.freq?.meta.max ?? 20000));
  const x = (f: number) => PAD.l + freqPos(f, 20, 20000) * pw;
  const y = (db: number) => PAD.t + (1 - (db - gMin) / (gMax - gMin)) * ph;

  let sel = $state(0);
  const on = $derived.by(() => { void store.rev; return eq.on ? eq.on.value === "ON" : true; });
  /** Current numbers per band, re-read whenever the tree changes. */
  const vals = $derived.by(() => {
    void store.rev;
    return eq.bands.map((b) => ({
      i: b.index, gain: Number(b.gain?.value ?? 0), freq: Number(b.freq?.value ?? 1000),
      q: Number(b.q?.value ?? 0.7), type: String(b.type?.value ?? "BP"), slope: slopeDb(b.slope?.value),
    }));
  });
  const curve = $derived.by(() => {
    const pts: string[] = [];
    for (let k = 0; k <= 160; k++) {
      const f = freqAt(k / 160, 20, 20000);
      const db = vals.reduce((s, v) => s + bandDb(v.type, v.gain, v.freq, v.q, f, v.slope), 0);
      pts.push(`${x(f).toFixed(1)},${y(Math.max(gMin, Math.min(gMax, db))).toFixed(1)}`);
    }
    return pts;
  });
  const line = $derived("M" + curve.join(" L"));
  const area = $derived(`${line} L${PAD.l + pw},${y(0)} L${PAD.l},${y(0)} Z`);
  const gridF = [50, 100, 200, 500, 1000, 2000, 5000, 10000];
  const gridDb = $derived([gMin, gMin / 2, 0, gMax / 2, gMax]);
  const fmtF = (f: number) => (f >= 1000 ? `${f / 1000}k` : String(f));
  const live = (n?: Node) => !!n && store.editing && isEditable(n);
  const clamp = (n: Node, v: number) => Math.min(Number(n.meta.max), Math.max(Number(n.meta.min), v));
  const handleY = (v: { gain: number; type: string }) => y(hasGain(v.type) ? v.gain : 0);

  function drag(e: PointerEvent, i: number) {
    sel = i;
    const band = eq.bands[i];
    if (!live(band.freq)) return;
    const svg = (e.currentTarget as SVGElement).ownerSVGElement!;
    const el = e.currentTarget as SVGElement;
    el.setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent) => {
      const r = svg.getBoundingClientRect();
      const px = ((ev.clientX - r.left) / r.width) * W, py = ((ev.clientY - r.top) / r.height) * H;
      const f = freqAt((px - PAD.l) / pw, 20, 20000);
      store.setValue(band.freq!.path, Math.round(clamp(band.freq!, f)));
      if (live(band.gain) && hasGain(vals[i].type)) {
        const db = gMin + (1 - (py - PAD.t) / ph) * (gMax - gMin);
        store.setValue(band.gain!.path, Number(clamp(band.gain!, db).toFixed(1)));
      }
    };
    const up = () => { el.removeEventListener("pointermove", move); el.removeEventListener("pointerup", up); el.removeEventListener("pointercancel", up); };
    el.addEventListener("pointermove", move); el.addEventListener("pointerup", up); el.addEventListener("pointercancel", up);
  }
  function key(e: KeyboardEvent, i: number) {
    const band = eq.bands[i], v = vals[i];
    const step = e.shiftKey ? 5 : 1;
    if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      if (!live(band.gain) || !hasGain(v.type)) return;
      e.preventDefault();
      store.setValue(band.gain!.path, Number(clamp(band.gain!, v.gain + (e.key === "ArrowUp" ? 0.5 : -0.5) * step).toFixed(1)));
    } else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      if (!live(band.freq)) return;
      e.preventDefault();
      const pos = freqPos(v.freq, fMin, fMax) + (e.key === "ArrowRight" ? 0.01 : -0.01) * step;
      store.setValue(band.freq!.path, Math.round(clamp(band.freq!, freqAt(pos, fMin, fMax))));
    }
  }
  let menu = $state<{ x: number; y: number; base: string; index: number } | null>(null);
  /** Right-click (or the Menu key) on a band's handle or tab: select it and offer its two resets. */
  function bandMenu(e: MouseEvent, i: number) {
    e.preventDefault();
    sel = i;
    const r = (e.currentTarget as Element).getBoundingClientRect();
    const keyboard = e.clientX === 0 && e.clientY === 0;
    menu = { x: Math.min(keyboard ? r.left + r.width / 2 : e.clientX, window.innerWidth - 220), y: Math.min(keyboard ? r.bottom : e.clientY, window.innerHeight - 120), base: GLOBAL_EQ_BANDS, index: i };
  }
  const flatten = () => {
    if (!store.requireEditing("flatten the Global EQ")) return;
    for (const b of eq.bands) if (b.gain) store.setValue(b.gain.path, typeof b.gain.meta.def === "number" ? b.gain.meta.def : 0);
  };
  /** A node's value, re-read whenever the tree changes (a node object is not reactive by itself). */
  const current = (n: Node) => { void store.rev; return n.value; };
  const cur = $derived(eq.bands[sel] ?? eq.bands[0]);
  /** A low or high pass has a slope and no gain; every other type has a gain and no slope. */
  const curType = $derived.by(() => { void store.rev; return cur.type?.value; });
  const shown = $derived([hasGain(curType) ? cur.gain : cur.slope, cur.freq, cur.q, cur.type].filter((n): n is Node => !!n));
  const summary = (i: number) => { const v = vals[i]; const b = eq.bands[i]; const freq = b.freq ? formatFloat(b.freq) : ""; return hasGain(v.type) && b.gain ? t("editor.eq.bandSummaryGain", { n: i + 1, freq, gain: formatFloat(b.gain) }) : t("editor.eq.bandSummary", { n: i + 1, freq }); };
</script>

<section class="geq" data-testid="global-eq" aria-label="Global EQ">
  <div class="head">
    <h3>Global EQ</h3>
    <span class="grow"></span>
    {#if eq.on}<PowerSwitch path={eq.base} {on} name="Global EQ" />{/if}
  </div>
  <div class="card" class:off={!on}>
    <div class="bar">
      <span class="ttl">Parametric EQ</span>
      <button type="button" class="pill-btn" data-testid="geq-flatten" onclick={flatten}>{t("editor.eq.flatten")}</button>
    </div>
    <svg viewBox="0 0 {W} {H}" role="group" aria-label={t("editor.eq.curve")} data-testid="geq-graph">
      {#each gridDb as d (d)}
        <line class="grid" class:zero={d === 0} x1={PAD.l} x2={PAD.l + pw} y1={y(d)} y2={y(d)} />
        <text class="ax" x={PAD.l - 6} y={y(d) + 3} text-anchor="end">{d > 0 ? "+" : ""}{Number.isInteger(d) ? d : d.toFixed(1)}</text>
      {/each}
      {#each gridF as f (f)}
        <line class="grid" x1={x(f)} x2={x(f)} y1={PAD.t} y2={PAD.t + ph} />
        <text class="ax" x={x(f)} y={H - 6} text-anchor="middle">{fmtF(f)}</text>
      {/each}
      <path class="area" d={area} /><path class="curve" d={line} data-testid="geq-curve" />
      {#each vals as v (v.i)}
        <g class="handle" class:sel={sel === v.i} transform="translate({x(v.freq)} {handleY(v)})" role="slider" tabindex="0"
          aria-label={t("editor.eq.band", { n: v.i + 1 })} aria-valuetext={summary(v.i)} aria-valuemin={gMin} aria-valuemax={gMax} aria-valuenow={v.gain}
          data-testid="geq-handle" onpointerdown={(e) => drag(e, v.i)} onfocus={() => (sel = v.i)} onkeydown={(e) => key(e, v.i)} oncontextmenu={(e) => bandMenu(e, v.i)}>
          <circle r="18" class="hit" /><circle r="9" class="dot" /><text y="3.5" text-anchor="middle">{v.i + 1}</text>
        </g>
      {/each}
    </svg>
    <div class="tabs" role="tablist" aria-label={t("editor.eq.bandTabs")}>
      {#each eq.bands as b (b.index)}
        <button type="button" role="tab" class="tab" aria-selected={sel === b.index} data-testid="geq-band" onclick={() => (sel = b.index)} oncontextmenu={(e) => bandMenu(e, b.index)}>{b.index + 1}</button>
      {/each}
    </div>
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div class="ctrls" data-testid="geq-controls" oncontextmenu={(e) => bandMenu(e, cur.index)}>
      {#each shown as n (n.path)}
        {#if n.name.startsWith("slope_")}
          <div class="cell slope" data-testid="param" data-path={n.path}>
            <span class="lbl">{t("editor.eq.slope")}</span>
            <Segmented options={n.meta.options ?? []} value={current(n)} label={n.desc} disabled={!live(n)} text={(o) => String(slopeDb(o))} onpick={(o) => store.setValue(n.path, o)} />
          </div>
        {:else}<div class="cell"><Param node={n} /></div>{/if}
      {/each}
    </div>
    <div class="resets"><EqBandActions base={GLOBAL_EQ_BANDS} index={cur.index} /></div>
  </div>
</section>
<EqBandMenu bind:menu />

<style>
  .geq { margin-bottom: 20px; break-inside: avoid; }
  .head { display: flex; align-items: center; gap: 12px; margin: 0 0 6px 14px; }
  h3 { margin: 0; font-size: 11px; font-weight: 600; color: var(--muted); }
  .grow { flex: 1; }
  .card { background: var(--color-surface); border-radius: var(--radius-group); padding: 12px 14px 8px; }
  .card.off svg, .card.off .ctrls { opacity: .45; }
  .bar { display: flex; align-items: center; justify-content: space-between; margin-bottom: 6px; }
  .ttl { font-weight: 600; }
  .pill-btn { color: var(--color-accent); min-height: 32px; }
  svg { width: 100%; height: auto; display: block; touch-action: none; user-select: none; }
  .grid { stroke: var(--color-separator); stroke-width: 1; }
  .grid.zero { stroke: var(--color-text-tertiary); }
  .ax { fill: var(--color-text-tertiary); font-size: 10px; }
  .curve { fill: none; stroke: var(--color-accent); stroke-width: 2.5; stroke-linejoin: round; }
  .area { fill: var(--color-accent); opacity: .14; stroke: none; }
  .handle { cursor: grab; outline: none; }
  .handle .hit { fill: transparent; }
  .handle .dot { fill: var(--color-surface); stroke: var(--color-accent); stroke-width: 2; }
  .handle text { fill: var(--color-text); font-size: 11px; font-weight: 600; pointer-events: none; }
  .handle.sel .dot, .handle:focus-visible .dot { fill: var(--color-accent); }
  .handle.sel text, .handle:focus-visible text { fill: var(--color-white); }
  .tabs { display: flex; gap: 8px; justify-content: center; margin: 6px 0; }
  .tab { min-width: var(--size-touch); min-height: var(--size-touch); border: 0; border-radius: var(--radius-control); background: var(--fill); color: inherit; font: inherit; font-weight: 600; }
  .tab[aria-selected="true"] { background: var(--color-accent); color: var(--color-white); }
  .slope { grid-column: span 2; display: flex; flex-direction: column; justify-content: center; gap: 3px; padding: 2px 14px; }
  .slope { align-self: center; }
  .slope :global(.seg) { flex: none; }
  .slope :global(.seg button) { min-height: 30px; }
  .slope .lbl { font-size: 11px; color: var(--muted); }
  .resets { display: flex; justify-content: center; margin: 4px 0 2px; }
  .ctrls { display: grid; grid-template-columns: repeat(4, 1fr); }
  @media (max-width: 899px) { .ctrls { grid-template-columns: repeat(2, 1fr); } }
</style>
