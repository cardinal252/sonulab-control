<script lang="ts">
  import { onMount } from "svelte";
  import { store } from "../lib/store.svelte";
  import { centsText, tuneState, type Display } from "../lib/tuner";
  import Segmented from "./Segmented.svelte";
  import Switch from "./Switch.svelte";
  import { t } from "../lib/i18n.svelte";

  const node = (n: string) => store.tree?.get(`root\\settings\\tuner\\${n}`);
  const onNode = $derived(node("on_off"));
  const refNode = $derived(node("tuner\\ref"));
  const on = $derived.by(() => { void store.rev; return onNode?.value === "ON"; });
  const refOptions = $derived<string[]>(Array.isArray(refNode?.meta.options) ? (refNode!.meta.options as string[]) : []);
  const refIdx = $derived.by(() => { void store.rev; return refOptions.indexOf(String(refNode?.value)); });
  const stepRef = (d: number) => { const o = refOptions[refIdx + d]; if (refNode && o) store.setValue(refNode.path, o); };

  // Drawn every animation frame from the smoother, so the needle glides between ~30 Hz samples.
  let d = $state.raw<Display>({ active: false, note: null, octave: null, cents: 0, freq: 0, level: -60 });
  /** Strobe stripe phase: advances continuously, faster the further off the note is. */
  let phase = $state(0);
  onMount(() => {
    let raf = 0, last = 0;
    const tick = (t: number) => {
      const next = store.tuner.frame(t);
      // Idle and unchanged: nothing to redraw this frame.
      if (next.active || d.active || next.cents !== d.cents || next.level !== d.level) d = next;
      if (last) phase += d.cents * 2.4 * ((t - last) / 1000) * (d.active ? 1 : 0);
      last = t;
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  });

  const cents = $derived(d.cents);
  const tune = $derived(d.active ? tuneState(cents) : null);
  const colour = $derived(tune === "in" ? "var(--color-success)" : tune === "close" ? "var(--color-warning)" : tune === "off" ? "var(--color-danger)" : "var(--color-text-tertiary)");
  const levelPct = $derived(Math.max(0, Math.min(100, ((d.level + 60) / 60) * 100)));
  const idle = $derived(on ? t("chrome.tuner.idleOn") : t("chrome.tuner.idleOff"));
  const aria = $derived(d.active ? t("chrome.tuner.ariaAt", { cents: Math.round(cents) }) : t("chrome.tuner.ariaNone"));
  const wrap = (v: number, w: number) => ((v % w) + w) % w;

  const C = 360;
  const pt = (deg: number, r: number): [number, number] => { const a = ((deg - 90) * Math.PI) / 180; return [C + r * Math.cos(a), C + r * Math.sin(a)]; };
  const ticks = Array.from({ length: 21 }, (_, i) => {
    const c = -50 + i * 5, major = c % 10 === 0;
    const [x1, y1] = pt(c * 1.4, major ? 268 : 276), [x2, y2] = pt(c * 1.4, 292);
    return { x1, y1, x2, y2, major };
  });
  const labels = [-50, -25, 0, 25, 50].map((c) => { const [x, y] = pt(c * 1.4, 236); return { x, y: y + 5, text: c > 0 ? `+${c}` : String(c) }; });
  const [zx1, zy1] = pt(-7, 300), [zx2, zy2] = pt(7, 300);
  const zone = `M ${zx1} ${zy1} A 300 300 0 0 1 ${zx2} ${zy2}`;
  function key(e: KeyboardEvent) { if (e.key === "Escape") store.closeTuner(); }
</script>

<svelte:window onkeydown={key} />
<div class="tuner" data-testid="tuner-view">
  <header>
    <div class="side"></div>
    <div class="mid"><Segmented options={["Needle", "Strobe"]} value={store.tunerStyle === "strobe" ? "Strobe" : "Needle"} label={t("chrome.tuner.display")} text={(o) => t(o === "Strobe" ? "chrome.tuner.strobe" : "chrome.tuner.needle")}
      onpick={(o) => store.setTunerStyle(o === "Strobe" ? "strobe" : "needle")} /></div>
    <div class="side end"><button type="button" class="pill-btn primary" data-testid="tuner-done" onclick={() => store.closeTuner()}>{t("chrome.common.done")}</button></div>
  </header>
  <main>
    <div class="freq"><span>{t("chrome.tuner.freq")}</span><b data-testid="tuner-freq">{d.active ? d.freq.toFixed(1) : "–"} Hz</b></div>

    {#if store.tunerStyle === "needle"}
      <div class="stage" data-testid="tuner-needle">
        <svg width="720" height="400" viewBox="0 0 720 400" role="img" aria-label={aria}>
          <path d="M 60 360 A 300 300 0 0 1 660 360" fill="none" stroke="var(--color-surface)" stroke-width="22" stroke-linecap="round" />
          <path d={zone} fill="none" stroke="var(--color-success)" stroke-opacity=".55" stroke-width="22" />
          {#each ticks as t}<line x1={t.x1} y1={t.y1} x2={t.x2} y2={t.y2} stroke={t.major ? "var(--color-text-secondary)" : "var(--color-text-tertiary)"} stroke-width={t.major ? 3 : 2} stroke-linecap="round" />{/each}
          {#each labels as l}<text x={l.x} y={l.y} fill="var(--color-text-secondary)" font-size="13" text-anchor="middle">{l.text}</text>{/each}
          <g transform="rotate({cents * 1.4} 360 360)"><line x1="360" y1="360" x2="360" y2="92" stroke={colour} stroke-width="5" stroke-linecap="round" /></g>
          <circle cx="360" cy="360" r="12" fill="var(--color-text)" />
        </svg>
        <div class="big" style:color={colour}>
          <div class="note big-n">{d.note ?? "–"}<span class="oct">{d.octave ?? ""}</span></div>
          <div class="cents" data-testid="tuner-cents">{d.active ? centsText(cents) : idle}</div>
        </div>
        <div class="fs" style:left="0" style:color={d.active && cents < -5 ? colour : "var(--color-track)"} aria-hidden="true">&#9837;</div>
        <div class="fs" style:right="0" style:color={d.active && cents > 5 ? colour : "var(--color-track)"} aria-hidden="true">&#9839;</div>
      </div>
    {:else}
      <div class="strobe" data-testid="tuner-strobe">
        <div class="note-s" style:color={colour}>
          <div class="note">{d.note ?? "–"}<span class="oct s">{d.octave ?? ""}</span></div>
          <div class="cents">{d.active ? centsText(cents) : idle}</div>
        </div>
        <div class="bars">
          <svg width="720" height="200" viewBox="0 0 720 200" role="img" aria-label={aria}>
            <defs>
              <pattern id="sb1" width="24" height="60" patternUnits="userSpaceOnUse" patternTransform="translate({wrap(phase, 24)} 0)"><rect width="12" height="60" fill={colour} /></pattern>
              <pattern id="sb2" width="48" height="60" patternUnits="userSpaceOnUse" patternTransform="translate({wrap(phase * 2, 48)} 0)"><rect width="24" height="60" fill={colour} /></pattern>
              <pattern id="sb3" width="96" height="60" patternUnits="userSpaceOnUse" patternTransform="translate({wrap(phase * 4, 96)} 0)"><rect width="48" height="60" fill={colour} /></pattern>
            </defs>
            <rect x="0" y="10" width="720" height="60" fill="url(#sb1)" />
            <rect x="0" y="70" width="720" height="60" fill="url(#sb2)" opacity=".85" />
            <rect x="0" y="130" width="720" height="60" fill="url(#sb3)" opacity=".7" />
            <line x1="360" y1="0" x2="360" y2="200" stroke="var(--color-text)" stroke-width="2" stroke-dasharray="6 6" opacity=".7" />
          </svg>
        </div>
        <div class="legend"><span>{t("chrome.tuner.legendFlat")}</span><span>{t("chrome.tuner.legendStill")}</span><span>{t("chrome.tuner.legendSharp")}</span></div>
      </div>
    {/if}

    <div class="card">
      <div class="r"><span class="l">{t("chrome.tuner.onPedal")}</span>
        <Switch on={on} label={t("chrome.tuner.enabled")} disabled={!onNode} onchange={(next) => store.setValue(onNode!.path, next ? "ON" : "OFF")} /></div>
      <div class="r"><span class="l">{t("chrome.tuner.reference")}</span>
        <button type="button" class="step" aria-label={t("chrome.tuner.lower")} disabled={refIdx <= 0} onclick={() => stepRef(-1)}>&minus;</button>
        <span class="refv" data-testid="tuner-ref">{refNode?.value ?? "–"} Hz</span>
        <button type="button" class="step" aria-label={t("chrome.tuner.raise")} disabled={refIdx < 0 || refIdx >= refOptions.length - 1} onclick={() => stepRef(1)}>+</button></div>
      <div class="r"><span class="l lw">{t("chrome.tuner.level")}</span><div class="meter"><div style:width="{levelPct}%"></div></div><span class="lv">{d.level.toFixed(0)} dB</span></div>
    </div>
  </main>
</div>

<style>
  .tuner { height: 100%; display: flex; flex-direction: column; background: var(--color-bg); }
  header { flex: none; height: var(--size-toolbar); display: flex; align-items: center; padding: 0 16px; background: var(--color-toolbar); border-bottom: 1px solid var(--hairline); }
  .side { width: 380px; } .side.end { display: flex; justify-content: flex-end; align-items: center; gap: 12px; }
  .mid { flex: 1; display: flex; justify-content: center; } .mid :global(*) { max-width: 220px; }
  main { flex: 1; min-height: 0; overflow: auto; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 28px; padding: 24px 40px; }
  .freq { display: flex; align-items: baseline; gap: 10px; color: var(--muted); font-size: 14px; }
  .freq b { color: var(--color-text); font-size: 20px; font-weight: 500; font-variant-numeric: tabular-nums; }
  .stage { position: relative; width: 720px; max-width: 100%; height: 400px; flex: none; }
  .stage svg { width: 100%; height: 100%; }
  .big { position: absolute; left: 0; right: 0; top: 150px; text-align: center; }
  .note { font-size: 150px; line-height: 1; font-weight: 600; letter-spacing: -0.04em; }
  .oct { font-size: 48px; font-weight: 500; color: var(--muted); vertical-align: top; margin-left: 4px; } .oct.s { font-size: 40px; }
  .cents { margin-top: 8px; font-size: 20px; font-variant-numeric: tabular-nums; }
  .fs { position: absolute; bottom: 10px; font-size: 34px; }
  .strobe { width: 720px; max-width: 100%; height: 400px; flex: none; display: flex; flex-direction: column; align-items: center; justify-content: space-between; }
  .note-s { text-align: center; } .note-s .note { font-size: 110px; }
  .bars { width: 100%; border-radius: 14px; background: var(--color-black); overflow: hidden; border: 1px solid var(--color-separator); }
  .bars svg { display: block; width: 100%; height: auto; }
  .legend { width: 100%; display: flex; justify-content: space-between; color: var(--muted); font-size: 12px; }
  .card { width: 720px; max-width: 100%; background: var(--color-surface); border-radius: var(--radius-group); overflow: hidden; flex: none; }
  .r { min-height: 52px; padding: 0 8px 0 14px; display: flex; align-items: center; gap: 16px; border-bottom: 1px solid var(--color-separator); }
  .r:last-child { border-bottom: 0; } .l { flex: 1; } .lw { flex: none; width: 150px; }
  .step { width: var(--size-touch); height: 36px; border-radius: var(--radius-control); background: var(--fill); font-size: 20px; } .step:disabled { opacity: 0.45; }
  .refv { width: 80px; text-align: center; font-variant-numeric: tabular-nums; }
  .meter { flex: 1; height: 8px; border-radius: 4px; background: var(--color-track); overflow: hidden; } .meter div { height: 100%; background: var(--color-success); }
  .lv { width: 60px; text-align: right; color: var(--muted); font-variant-numeric: tabular-nums; }
</style>
