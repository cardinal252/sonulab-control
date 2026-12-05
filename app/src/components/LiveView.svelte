<script lang="ts">
  import { onMount } from "svelte";
  import { store } from "../lib/store.svelte";
  import { chainSlots, currentPreset, presetLabel, presetList, isBlockOn } from "../lib/model";
  import { blockName } from "../lib/blocks";
  import { bankSwitches, liveKnobs } from "../lib/live";
  import Dial from "./Dial.svelte";

  const cur = $derived.by(() => { void store.rev; return store.tree ? currentPreset(store.tree) : ""; });
  const idx = $derived.by(() => { void store.rev; return store.tree ? presetList(store.tree).find((p) => p.name === cur)?.index : undefined; });
  const sw = $derived.by(() => { void store.rev; return store.tree ? bankSwitches(store.tree, cur) : { banked: true, bank: 0, letter: "", buttons: [] }; });
  const bpm = $derived.by(() => { void store.rev; const n = store.tree?.get("root\\app\\output\\tempo_bpm"); const v = Number(n?.value); return Number.isFinite(v) && n ? `${v.toFixed(1)} BPM` : ""; });
  const knobs = $derived.by(() => { void store.rev; return store.tree ? liveKnobs(store.tree) : []; });
  const chain = $derived.by(() => {
    void store.rev;
    const t = store.tree;
    return t ? chainSlots(t).filter((s) => s.path).map((s) => ({ name: blockName(t, s.path!), on: isBlockOn(t, s.path!) === true })) : [];
  });

  function key(e: KeyboardEvent) {
    if (e.key !== "Escape" || store.prompt || e.defaultPrevented) return;
    store.exitLive();
  }

  // Keep the screen awake while performing, where the platform allows it.
  onMount(() => {
    let lock: { release(): Promise<void> } | undefined;
    let gone = false;
    const wl = (navigator as unknown as { wakeLock?: { request(t: "screen"): Promise<{ release(): Promise<void> }> } }).wakeLock;
    void wl?.request("screen").then((l) => { if (gone) void l.release(); else lock = l; }).catch(() => {});
    return () => { gone = true; void lock?.release().catch(() => {}); };
  });
</script>

<svelte:window onkeydown={key} />
<div class="live" data-testid="live-view">
  <header>
    <span class="status"><i></i>{store.name} · live</span>
    <span class="actions"><button type="button" class="pill-btn" data-testid="live-tuner" onclick={() => store.openTuner()}>Tuner</button><button type="button" class="pill-btn primary" data-testid="live-done" onclick={() => store.exitLive()}>Done</button></span>
  </header>

  <main>
    <section aria-label="Active preset" class="preset">
      <div class="sub" data-testid="live-sub">{#if sw.banked}Bank {String(sw.bank + 1).padStart(2, "0")}{sw.letter ? ` · Preset ${sw.letter}` : ""}{idx !== undefined ? ` (${presetLabel(idx)})` : ""}{:else}Preset {idx !== undefined ? presetLabel(idx, 1) : ""}{/if}</div>
      <div class="row">
        <button type="button" class="step" aria-label="Previous preset" data-testid="live-prev" onclick={() => store.stepPreset(-1)}>
          <svg width="22" height="32" viewBox="0 0 12 18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 2L2 9l7 7" /></svg>
        </button>
        <h1 data-testid="live-preset">{cur}</h1>
        <button type="button" class="step" aria-label="Next preset" data-testid="live-next" onclick={() => store.stepPreset(1)}>
          <svg width="22" height="32" viewBox="0 0 12 18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 2l7 7-7 7" /></svg>
        </button>
      </div>
    </section>

    {#if bpm}<div class="tempo" data-testid="live-tempo">{bpm}</div>{/if}

    {#if sw.banked}<section aria-label="Footswitches" class="switches">
      {#each sw.buttons as b (b.key)}
        {@const on = b.preset !== null && b.preset === cur}
        <button type="button" class="fs" class:on disabled={b.preset === null} aria-pressed={on} aria-label={b.preset ? `${b.key}: ${b.preset}` : `${b.key}: empty`} data-testid="live-fs" onclick={() => b.preset && store.selectPreset(b.preset)}>
          <span class="cap"><span class="letter">{b.key}</span></span>
          <span class="name">{b.preset ?? "Empty"}</span>
          <span class="hint">{on ? "Active" : b.preset ? "Tap to switch" : ""}</span>
        </button>
      {/each}
    </section>{/if}

    <section aria-label="Knobs" class="knobs">
      {#each knobs as k (k.n)}
        <div class="knob" data-testid="live-knob" data-assigned={k.assigned ? "true" : "false"}>
          {#if k.node}
            <Dial node={k.node} label={`[F${k.n}] ${k.node.desc}`} />
          {:else}
            <div class="missing">[F{k.n}] n/a</div>
          {/if}
        </div>
      {/each}
    </section>
    <p class="caption" data-testid="live-caption">Default mapping: amp Low, Mid, Treble, Gain</p>

    <section aria-label="Signal chain" class="chain">
      {#each chain as c, i (i)}
        <span class="pill" class:off={!c.on}><i></i>{c.name}</span>
      {/each}
    </section>
  </main>
</div>

<style>
  .live { height: 100%; display: flex; flex-direction: column; background: var(--color-bg); color: var(--color-text); }
  header { flex: none; height: var(--size-toolbar); display: flex; align-items: center; justify-content: space-between; padding: 0 20px; background: var(--color-toolbar); border-bottom: 1px solid var(--hairline); }
  .status { display: flex; align-items: center; gap: 6px; font-size: 12px; color: var(--muted); }
  .status i { width: 7px; height: 7px; border-radius: 50%; background: var(--color-success); }
  .actions { display: flex; gap: 8px; }
  main { flex: 1; min-height: 0; overflow-y: auto; display: flex; flex-direction: column; padding: 28px 40px 20px; gap: 28px; }
  .preset { text-align: center; }
  .sub { font-size: 14px; font-weight: 600; color: var(--muted); }
  .tempo { text-align: center; font-size: 28px; font-weight: 600; font-variant-numeric: tabular-nums; margin-top: -12px; }
  .row { display: flex; align-items: center; justify-content: center; gap: 20px; margin-top: 6px; }
  h1 { margin: 0; font-size: clamp(36px, 6vw, 76px); line-height: 1.04; font-weight: 700; letter-spacing: -0.03em; }
  .step { flex: none; width: 64px; height: 64px; border-radius: 50%; display: grid; place-items: center; background: var(--fill); }
  .switches { flex: 1; display: flex; justify-content: center; align-items: center; gap: 28px; flex-wrap: wrap; }
  .fs { width: min(330px, 30%); min-width: 160px; display: flex; flex-direction: column; align-items: center; gap: 12px; padding: 8px; border-radius: 20px; }
  .fs:disabled { opacity: 0.4; }
  .cap { width: 148px; height: 148px; border-radius: 50%; display: grid; place-items: center; box-sizing: border-box; background: var(--color-surface); border: 3px solid var(--color-track); }
  .fs.on .cap { background: var(--color-accent); border-color: var(--color-accent); box-shadow: 0 0 0 6px color-mix(in srgb, var(--color-accent) 30%, transparent); }
  .letter { font-size: 44px; font-weight: 700; color: var(--muted); }
  .fs.on .letter { color: var(--color-white); }
  .name { font-size: 24px; font-weight: 600; text-align: center; color: var(--muted); }
  .fs.on .name { color: var(--color-text); }
  .hint { font-size: 14px; color: var(--muted); min-height: 18px; }
  .knobs { flex: none; display: flex; justify-content: center; gap: 14px; flex-wrap: wrap; }
  .knob { min-width: 140px; padding: 6px 14px; border-radius: 14px; background: var(--color-surface); display: grid; place-items: center; font-size: 13px; }
  .knob :global(.v) { font-size: 16px; font-weight: 600; }
  .knob :global(.l) { font-size: 13px; }
  .missing { color: var(--muted); padding: 30px 0; }
  .caption { margin: -14px 0 0; text-align: center; font-size: 12px; color: var(--muted); }
  .chain { flex: none; display: flex; flex-wrap: wrap; gap: 6px; justify-content: center; }
  .pill { display: flex; align-items: center; gap: 6px; height: 30px; padding: 0 10px; border-radius: 15px; background: var(--color-surface); font-size: 12px; }
  .pill i { width: 6px; height: 6px; border-radius: 50%; background: var(--color-success); }
  .pill.off { color: var(--color-text-tertiary); }
  .pill.off i { background: var(--color-text-tertiary); }
  .step:focus-visible, .fs:focus-visible { outline: 3px solid color-mix(in srgb, var(--color-accent) 50%, transparent); outline-offset: 2px; }
</style>
