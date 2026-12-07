<script lang="ts">
  import { onMount } from "svelte";
  import { store } from "../lib/store.svelte";
  import { chainSlots, currentPreset, presetLabel, presetList, isBlockOn } from "../lib/model";
  import { blockName } from "../lib/blocks";
  import { bankSwitches, liveKnobs } from "../lib/live";
  import { songName } from "../lib/library";
  import { getPref, setPref } from "../lib/prefs";
  import Dial from "./Dial.svelte";
  import PdfView from "./PdfView.svelte";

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

  const setlist = $derived.by(() => { void store.rev; return store.activeSetlist; });
  const song = $derived.by(() => {
    const l = setlist;
    if (!l) return null;
    const at = l.items.findIndex((i) => i.preset === cur);
    const next = l.items.slice(at + 1).find((i) => presetList(store.tree!).some((p) => p.name === i.preset));
    return { at, total: l.items.length, title: at >= 0 ? l.items[at].song.trim() : "", note: at >= 0 ? l.items[at].note : "", pdf: at >= 0 ? l.items[at].pdf : undefined, next: next ?? null };
  });

  // Notes view: the song's note full screen (lyrics, a chart), with a text size that is remembered.
  let notes = $state(false);
  const SIZES = [16, 20, 24, 30, 38, 48, 60];
  let size = $state(Math.min(SIZES.length - 1, Math.max(0, Number(getPref("stomp.liveNotesSize")) || 2)));
  const bump = (d: number) => { size = Math.min(SIZES.length - 1, Math.max(0, size + d)); setPref("stomp.liveNotesSize", String(size)); };
  let sheet: HTMLElement | undefined = $state();
  $effect(() => { void song?.at; if (sheet) sheet.scrollTop = 0; });

  function key(e: KeyboardEvent) {
    if (store.prompt || e.defaultPrevented) return;
    if (e.key === "Escape") return notes ? (notes = false) : store.exitLive();
    // Arrow keys and Page Up/Down (what page-turner and foot controllers send) step the setlist, or the presets without one.
    const dir = e.key === "ArrowRight" || e.key === "PageDown" ? 1 : e.key === "ArrowLeft" || e.key === "PageUp" ? -1 : 0;
    if (!dir || e.metaKey || e.ctrlKey || e.altKey) return;
    e.preventDefault();
    void (setlist ? store.stepSetlist(dir) : store.stepPreset(dir));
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
    <span class="actions">{#if song}<button type="button" class="pill-btn" aria-pressed={notes} data-testid="live-notes-toggle" onclick={() => (notes = !notes)}>{notes ? "Controls" : "Notes"}</button>{/if}<button type="button" class="pill-btn iconbtn" data-testid="live-tuner" aria-label="Tuner" title="Tuner" onclick={() => store.openTuner()}><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 3v7a4 4 0 0 0 8 0V3" /><path d="M12 14v7" /></svg></button><button type="button" class="pill-btn primary" data-testid="live-done" onclick={() => store.exitLive()}>Done</button></span>
  </header>

  {#if notes && song}
    <main class="notesview" data-testid="live-notes">
      <div class="nhead">
        <button type="button" class="slbtn" aria-label="Previous song" data-testid="live-notes-prev" onclick={() => store.stepSetlist(-1)}>◀ Song</button>
        <div class="slmid">
          <div class="sltitle">{song.title || cur}</div>
          <div class="slhead muted"><span>{setlist?.name} · {song.at >= 0 ? `Song ${song.at + 1} of ${song.total}` : "not in the setlist"}</span></div>
        </div>
        <span class="sizes" role="group" aria-label="Text size">
          <button type="button" class="mini" aria-label="Smaller text" disabled={size === 0} data-testid="live-notes-smaller" onclick={() => bump(-1)}>A−</button>
          <button type="button" class="mini" aria-label="Larger text" disabled={size === SIZES.length - 1} data-testid="live-notes-larger" onclick={() => bump(1)}>A+</button>
        </span>
        <button type="button" class="slbtn" aria-label="Next song" data-testid="live-notes-next" onclick={() => store.stepSetlist(1)}>Song ▶</button>
      </div>
      <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
      <div class="sheet" bind:this={sheet} role="region" tabindex="0" aria-label="Notes" style:font-size="{SIZES[size]}px" data-testid="live-notes-text">{#if song.pdf}<PdfView id={song.pdf.id} name={song.pdf.name} />{#if song.note}<div class="pdfnote">{song.note}</div>{/if}{:else}{song.note || "No notes for this song."}{/if}</div>
    </main>
  {:else}
  <main>
    <section aria-label="Active preset" class="preset">
      <div class="sub" data-testid="live-sub">{#if sw.banked}Bank {String(sw.bank + 1).padStart(2, "0")}{sw.letter ? ` · Preset ${sw.letter}` : ""}{idx !== undefined ? ` (${presetLabel(idx)})` : ""}{:else}Preset {idx !== undefined ? presetLabel(idx, 1) : ""}{/if}</div>
      <div class="row">
        <button type="button" class="step" aria-label={setlist ? "Previous in setlist" : "Previous preset"} data-testid="live-prev" onclick={() => (setlist ? store.stepSetlist(-1) : store.stepPreset(-1))}>
          <svg width="22" height="32" viewBox="0 0 12 18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 2L2 9l7 7" /></svg>
        </button>
        <h1 data-testid="live-preset">{cur}</h1>
        <button type="button" class="step" aria-label={setlist ? "Next in setlist" : "Next preset"} data-testid="live-next" onclick={() => (setlist ? store.stepSetlist(1) : store.stepPreset(1))}>
          <svg width="22" height="32" viewBox="0 0 12 18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 2l7 7-7 7" /></svg>
        </button>
      </div>
    </section>

    {#if store.setlists.lists.length}
      <label class="slpick" data-testid="live-sl-pick-wrap"><span>Setlist</span>
        <select aria-label="Setlist" data-testid="live-sl-pick" value={setlist?.id ?? ""} onchange={(e) => store.setActiveSetlist(e.currentTarget.value || null)}>
          <option value="">None (step through the presets)</option>
          {#each store.setlists.lists as l (l.id)}<option value={l.id}>{l.name}</option>{/each}
        </select>
      </label>
    {/if}
    {#if setlist && song}
      <section aria-label="Setlist" class="setlist" data-testid="live-setlist">
        <div class="slhead"><span>{setlist.name}</span><span class="muted" data-testid="live-sl-pos">{song.at >= 0 ? `Song ${song.at + 1} of ${song.total}` : `${song.total} song${song.total === 1 ? "" : "s"}`}</span></div>
        <div class="slrow">
          <button type="button" class="slbtn" aria-label="Previous song" data-testid="live-sl-prev" onclick={() => store.stepSetlist(-1)}>◀ Song</button>
          <div class="slmid">
            {#if song.title}<div class="sltitle" data-testid="live-sl-title">{song.title}</div>{/if}
            <div class="slnote" data-testid="live-sl-note">{song.note || (song.at < 0 ? "This preset is not in the setlist" : "")}</div>
          </div>
          <button type="button" class="slbtn" aria-label="Next song" data-testid="live-sl-next" onclick={() => store.stepSetlist(1)}>Song ▶</button>
        </div>
        {#if song.next}<div class="slnext" data-testid="live-sl-next-up">Next: <b>{songName(song.next)}</b></div>{:else if song.at >= 0}<div class="slnext">Last song</div>{/if}
      </section>
    {/if}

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
  {/if}
</div>

<style>
  .pdfnote { margin-top: 16px; white-space: pre-wrap; }
  .live { height: 100%; display: flex; flex-direction: column; background: var(--color-bg); color: var(--color-text); }
  header { flex: none; height: var(--size-toolbar); display: flex; align-items: center; justify-content: space-between; padding: 0 20px; background: var(--color-toolbar); border-bottom: 1px solid var(--hairline); }
  .status { display: flex; align-items: center; gap: 6px; font-size: 12px; color: var(--muted); }
  .status i { width: 7px; height: 7px; border-radius: 50%; background: var(--color-success); }
  .actions { display: flex; gap: 8px; }
  .iconbtn { display: inline-grid; place-items: center; width: var(--size-touch); padding: 0; }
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
  .setlist { flex: none; max-width: 760px; width: 100%; align-self: center; display: flex; flex-direction: column; gap: 8px; padding: 12px 16px; border-radius: 14px; background: var(--color-surface); }
  .slpick { flex: none; align-self: center; display: flex; align-items: center; gap: 10px; font-size: 14px; color: var(--muted); }
  .slpick select { min-height: 44px; font-size: 16px; max-width: 60vw; }
  .slhead { display: flex; justify-content: space-between; font-weight: 600; }
  .slhead .muted, .slnext { color: var(--muted); font-size: 14px; font-weight: 500; }
  .slrow { display: flex; align-items: center; gap: 12px; }
  .slbtn { flex: none; min-height: 56px; padding: 0 20px; border-radius: 14px; background: var(--fill); font-size: 16px; font-weight: 600; }
  .slmid { flex: 1; min-width: 0; text-align: center; }
  .sltitle { font-size: 26px; font-weight: 700; line-height: 1.15; }
  .slnote { flex: 1; text-align: center; font-size: 22px; font-weight: 600; min-height: 28px; display: -webkit-box; -webkit-line-clamp: 3; line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; }
  .notesview { gap: 14px; padding-top: 16px; }
  .nhead { flex: none; display: flex; align-items: center; gap: 12px; }
  .nhead .slhead { justify-content: center; font-size: 14px; }
  .sizes { flex: none; display: flex; gap: 6px; }
  .mini { min-width: 48px; height: 48px; border-radius: 12px; background: var(--fill); font-weight: 600; }
  .mini:disabled { opacity: 0.35; }
  .sheet { flex: 1; min-height: 0; overflow-y: auto; white-space: pre-wrap; overflow-wrap: anywhere; line-height: 1.4; font-weight: 500; padding: 8px 4px 24px; }
  .sheet:focus-visible { outline: 3px solid color-mix(in srgb, var(--color-accent) 50%, transparent); outline-offset: 2px; }
  .slbtn:focus-visible { outline: 3px solid color-mix(in srgb, var(--color-accent) 50%, transparent); outline-offset: 2px; }
  .caption { margin: -14px 0 0; text-align: center; font-size: 12px; color: var(--muted); }
  .chain { flex: none; display: flex; flex-wrap: wrap; gap: 6px; justify-content: center; }
  .pill { display: flex; align-items: center; gap: 6px; height: 30px; padding: 0 10px; border-radius: 15px; background: var(--color-surface); font-size: 12px; }
  .pill i { width: 6px; height: 6px; border-radius: 50%; background: var(--color-success); }
  .pill.off { color: var(--color-text-tertiary); }
  .pill.off i { background: var(--color-text-tertiary); }
  .step:focus-visible, .fs:focus-visible { outline: 3px solid color-mix(in srgb, var(--color-accent) 50%, transparent); outline-offset: 2px; }
  /* iPhone portrait: the A / B / C footswitches stay in one row (all three on screen at once), names under them wrap to two lines */
  @media (max-width: 599px) {
    header { padding: 0 12px; }
    main { padding: 16px 12px 12px; gap: 18px; }
    .row { gap: 10px; }
    .step { width: 52px; height: 52px; }
    h1 { font-size: 30px; }
    .switches { flex-wrap: nowrap; align-items: flex-start; gap: 6px; }
    .fs { flex: 1 1 0; width: auto; min-width: 0; padding: 4px; gap: 8px; }
    .cap { width: min(92px, 100%); height: auto; aspect-ratio: 1; }
    .letter { font-size: 34px; }
    .name { font-size: 13px; line-height: 1.2; min-height: 2.4em; display: -webkit-box; -webkit-line-clamp: 3; line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; overflow-wrap: anywhere; }
    .tempo { font-size: 22px; margin-top: -6px; }
    .sltitle { font-size: 20px; }
    .slnote { font-size: 18px; }
    .slbtn { padding: 0 12px; }
  }
</style>
