<script lang="ts">
  import { store } from "../lib/store.svelte";
  import { librarySheet as sheet, type LibraryTab } from "../lib/librarysheet.svelte";
  import { hardwareBlock } from "../lib/policy";
  import { SONG_NOTE_MAX, parseImport, songName } from "../lib/library";
  import { SETLIST_MAX_BYTES } from "../lib/transfer";
  import { missingModels, type DiffRow, type SnapshotDiff } from "../lib/snapshot";
  import TemplatesPane from "./TemplatesPane.svelte";
  import { currentPreset, presetLabel, presetList } from "../lib/model";

  /** Effects (templates) is a development feature until recalling is confirmed on a pedal. */
  const TABS = $derived<[LibraryTab, string][]>([["library", "Snapshots"], ["changes", "Changes"], ["setlists", "Setlists"], ...(store.devMode ? [["templates", "Effects"] as [LibraryTab, string]] : [])]);
  const MAX_ROWS = 60;
  const fail = (e: unknown) => (sheet.error = e instanceof Error ? e.message : String(e));
  const fmt = (v: unknown) => (v === undefined ? "–" : typeof v === "number" ? String(Math.round(v * 1000) / 1000) : String(v));
  const day = (iso: string) => (iso ? iso.slice(0, 10) : "");

  const applyBlock = $derived.by(() => { void store.rev; return hardwareBlock(store.source, "presetImport") ?? (store.editing ? null : "Turn editing on (unlock) first."); });
  const presets = $derived.by(() => { void store.rev; return store.tree ? presetList(store.tree) : []; });
  const saved = $derived.by(() => { void store.rev; void store.compare; return store.diffFromSaved(); });
  const cmp = $derived.by(() => {
    void store.rev;
    const e = store.library.find((x) => x.id === sheet.compareId);
    return e ? { entry: e, diff: store.diffWithCurrent(e.snapshot) } : null;
  });
  const lists = $derived(store.setlists.lists);
  let listId = $state<string | null>(null);
  const list = $derived(lists.find((l) => l.id === listId) ?? lists.find((l) => l.id === store.setlists.active) ?? lists[0] ?? null);
  let newName = $state("");
  let pick = $state("");
  let fileInput = $state<HTMLInputElement>();
  // The big note editor: which song of the shown setlist is open in it.
  let big = $state<number | null>(null);
  const bigItem = $derived(list && big !== null ? list.items[big] ?? null : null);

  async function readFile(e: Event & { currentTarget: HTMLInputElement }) {
    const files = [...(e.currentTarget.files ?? [])];
    e.currentTarget.value = "";
    sheet.error = "";
    let added = 0;
    for (const f of files) {
      try {
        if (f.size > 100_000_000) throw new Error(`${f.name} is too large.`);
        added += store.addToLibrary(parseImport(await f.text())).length;
      } catch (err) { fail(err); }
    }
    if (added) store.notice = `Added ${added} snapshot${added === 1 ? "" : "s"} to the library.`;
    if (store.libraryError) sheet.error = store.libraryError;
  }
  let slFile = $state<HTMLInputElement>();
  async function readSetlists(e: Event & { currentTarget: HTMLInputElement }) {
    const files = [...(e.currentTarget.files ?? [])];
    e.currentTarget.value = "";
    sheet.error = "";
    for (const f of files) {
      try {
        if (f.size > SETLIST_MAX_BYTES) throw new Error(`${f.name} is too large.`);
        const ids = store.importSetlists(await f.text());
        listId = ids[0] ?? listId;
      } catch (err) { fail(err); }
    }
  }
  async function exportSetlists(ids?: string[]) {
    sheet.error = "";
    try { await store.exportSetlists(ids); } catch (err) { fail(err); }
  }
  function keep() {
    sheet.error = "";
    const e = store.saveToLibrary();
    if (!e) sheet.error = store.libraryError || "Nothing to keep.";
    else store.notice = `Kept “${e.snapshot.name}” in the library.`;
  }
  const rows = (d: SnapshotDiff | null): DiffRow[] => (d ? [...d.models, ...d.rows] : []);
  const addToList = () => { if (list && pick) store.addToSetlist(list.id, pick); };
  function createList() {
    const id = store.createSetlist(newName);
    listId = id;
    newName = "";
  }
</script>

<svelte:window onkeydown={(e) => { if (sheet.open && e.key === "Escape") { e.preventDefault(); if (big !== null) big = null; else sheet.close(); } }} />

{#if sheet.open && store.tree}
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
  <div class="scrim" data-testid="library-scrim" onclick={(e) => { if (e.target === e.currentTarget) sheet.close(); }}>
    <div class="sheet" role="dialog" aria-modal="true" aria-labelledby="ls-title" data-testid="library-sheet">
      <header>
        <h2 id="ls-title">Library</h2>
        <div class="tabs" role="tablist">
          {#each TABS as [k, l] (k)}
            <button type="button" role="tab" aria-selected={sheet.tab === k} class:on={sheet.tab === k} data-testid="ls-tab-{k}" onclick={() => { sheet.tab = k; sheet.error = ""; }}>{l}</button>
          {/each}
        </div>
        <button type="button" class="x" aria-label="Close" data-testid="ls-close" onclick={() => sheet.close()}>×</button>
      </header>
      {#if sheet.error}<p class="err" role="alert" data-testid="ls-error">{sheet.error}</p>{/if}

      <div class="content">
        {#if sheet.tab === "library"}
          <div class="bar">
            <button type="button" class="pill-btn primary" data-testid="ls-keep" onclick={keep}>Keep current sound</button>
            <button type="button" class="pill-btn" data-testid="ls-import" onclick={() => fileInput?.click()}>Import file…</button>
            <input bind:this={fileInput} type="file" accept=".json,application/json" multiple hidden data-testid="ls-file" onchange={readFile} />
            <span class="grow"></span>
            <span class="muted small" data-testid="ls-count">{store.library.length} of {store.libraryLimit}</span>
          </div>
          <p class="muted small">A snapshot is the sound of one preset: every parameter, the chain and the models. Kept on this computer; export a file to share or keep it safe. Import also takes a whole-pedal backup (made in Settings > Device).</p>
          {#if store.applyReport}
            {@const r = store.applyReport}
            <div class="report" data-testid="ls-report">
              <b>Applied “{r.name}”</b>: {r.applied} value{r.applied === 1 ? "" : "s"}{r.chain ? " and the chain" : ""}. Save to keep it, or undo.
              {#if r.skipped.length}
                <details><summary>{r.skipped.length} skipped</summary><ul>{#each r.skipped as k, i (i)}<li>{k.label}: {k.why}</li>{/each}</ul></details>
              {/if}
              <button type="button" class="pill-btn" onclick={() => (store.applyReport = null)}>Dismiss</button>
            </div>
          {/if}
          <ul class="items" data-testid="ls-items">
            {#each store.library as e (e.id)}
              {@const miss = missingModels(store.tree, e.snapshot)}
              <li data-testid="ls-item">
                <div class="head">
                  <span class="name">{e.snapshot.name}</span>
                  <span class="muted small">{day(e.added)}{e.snapshot.firmware ? ` · firmware ${e.snapshot.firmware}` : ""}</span>
                </div>
                <input class="note" aria-label="Note for {e.snapshot.name}" placeholder="Note" maxlength="500" value={e.note} data-testid="ls-note" onchange={(ev) => store.setLibraryNote(e.id, ev.currentTarget.value)} />
                {#if miss.length}<p class="warn small" data-testid="ls-missing">Uses {miss.length} model{miss.length === 1 ? "" : "s"} or IR{miss.length === 1 ? "" : "s"} this pedal does not hold: {miss.map((m) => m.name).join(", ")}. Those choices are skipped when applied.</p>{/if}
                <div class="acts">
                  <button type="button" class="pill-btn" aria-pressed={sheet.compareId === e.id} data-testid="ls-compare" onclick={() => (sheet.compareId = sheet.compareId === e.id ? null : e.id)}>Compare</button>
                  <button type="button" class="pill-btn" disabled={!!applyBlock} title={applyBlock ?? "Make the current preset sound like this (you can undo, or save it)"} data-testid="ls-apply" onclick={() => store.applySnapshot(e.snapshot)}>Apply to this preset</button>
                  <button type="button" class="pill-btn" disabled={!!applyBlock} title={applyBlock ?? "Store this as a new preset in the first empty slot"} data-testid="ls-new" onclick={() => store.importAsNew(e.snapshot)}>Create preset</button>
                  <button type="button" class="pill-btn" data-testid="ls-export" onclick={() => store.exportSnapshot(e.snapshot).catch(fail)}>Export…</button>
                  {#if sheet.confirmDelete === e.id}
                    <button type="button" class="pill-btn danger" data-testid="ls-delete-yes" onclick={() => { store.removeFromLibrary(e.id); sheet.confirmDelete = null; if (sheet.compareId === e.id) sheet.compareId = null; }}>Delete</button>
                    <button type="button" class="pill-btn" onclick={() => (sheet.confirmDelete = null)}>Keep</button>
                  {:else}
                    <button type="button" class="pill-btn" aria-label="Delete {e.snapshot.name}" data-testid="ls-delete" onclick={() => (sheet.confirmDelete = e.id)}>Delete</button>
                  {/if}
                </div>
                {#if cmp && cmp.entry.id === e.id}
                  {@render diffTable(cmp.diff, "Now", "Snapshot")}
                {/if}
              </li>
            {:else}
              <li class="muted" data-testid="ls-empty">Nothing kept yet. “Keep current sound” stores the preset on screen, edits included.</li>
            {/each}
          </ul>
          {#if applyBlock && hardwareBlock(store.source, "presetImport")}<p class="muted small" data-testid="ls-blocked">{hardwareBlock(store.source, "presetImport")}</p>{/if}

        {:else if sheet.tab === "templates" && store.devMode}
          <TemplatesPane />
        {:else if sheet.tab === "changes"}
          <div class="bar">
            <span data-testid="ls-changes-title"><b>{currentPreset(store.tree)}</b>: {store.dirty ? "edited" : "same as saved"}</span>
            <span class="grow"></span>
            <button type="button" class="pill-btn" data-testid="ls-ab" disabled={!store.dirty && !store.compare} onclick={() => store.toggleCompare()}>{store.compare === "saved" ? "Show my edits (B)" : store.compare === "edited" ? "Show saved (A)" : "Compare A/B"}</button>
          </div>
          <p class="muted small">What differs from the preset as it was last loaded or saved here. A/B flips the pedal between the two without storing anything.</p>
          {@render diffTable(saved, "Saved", "Now", true)}

        {:else}
          <div class="bar">
            <select aria-label="Setlist" data-testid="sl-select" value={list?.id ?? ""} onchange={(e) => (listId = e.currentTarget.value || null)}>
              {#each lists as l (l.id)}<option value={l.id}>{l.name}{store.setlists.active === l.id ? " (in Live)" : ""}</option>{:else}<option value="">No setlists</option>{/each}
            </select>
            {#if list}
              <label class="inline"><input type="checkbox" checked={store.setlists.active === list.id} data-testid="sl-active" onchange={(e) => store.setActiveSetlist(e.currentTarget.checked ? list.id : null)} /> Use in Live</label>
              <input class="rename" aria-label="Setlist name" value={list.name} maxlength="60" data-testid="sl-name" onchange={(e) => store.renameSetlist(list.id, e.currentTarget.value)} />
              <button type="button" class="pill-btn" data-testid="sl-delete" onclick={() => store.deleteSetlist(list.id)}>Delete setlist</button>
            {/if}
          </div>
          <form class="bar" onsubmit={(e) => { e.preventDefault(); createList(); }}>
            <input placeholder="New setlist name" aria-label="New setlist name" maxlength="60" bind:value={newName} data-testid="sl-new-name" />
            <button type="submit" class="pill-btn primary" data-testid="sl-create">Create</button>
            <button type="button" class="pill-btn" data-testid="sl-import" onclick={() => slFile?.click()}>Import…</button>
            <input bind:this={slFile} type="file" accept=".json,application/json" multiple hidden data-testid="sl-file" onchange={readSetlists} />
            {#if list}<button type="button" class="pill-btn" data-testid="sl-export" onclick={() => exportSetlists([list.id])}>Export this</button>{/if}
            {#if lists.length > 1}<button type="button" class="pill-btn" data-testid="sl-export-all" onclick={() => exportSetlists()}>Export all</button>{/if}
          </form>
          {#if list}
            <ol class="songs" data-testid="sl-items">
              {#each list.items as it, i (i)}
                {@const exists = presets.some((p) => p.name === it.preset)}
                <li data-testid="sl-item">
                  <span class="n">{i + 1}</span>
                  <span class="sn" class:gone={!exists}>
                    <input class="song" aria-label="Song name for {it.preset}" placeholder="Song name" maxlength="60" value={it.song} data-testid="sl-song" onchange={(e) => store.setSetlistSong(list.id, i, e.currentTarget.value)} />
                    <span class="small pn">{it.preset}{#if !exists} (not on the pedal){/if}</span>
                  </span>
                  <textarea class="snote" rows="2" aria-label="Note for {songName(it)}" placeholder="Notes (capo, tuning, cue, lyrics, chords…)" maxlength={SONG_NOTE_MAX} value={it.note} data-testid="sl-note" onchange={(e) => store.setSetlistNote(list.id, i, e.currentTarget.value)}></textarea>
                  {#if it.pdf}
                    <span class="pdf" data-testid="sl-pdf-name" title={it.pdf.name}>PDF: {it.pdf.name.slice(0, 24)}</span>
                    <button type="button" class="mini" aria-label="Remove the PDF from {songName(it)}" data-testid="sl-pdf-remove" onclick={() => store.removeSetlistPdf(list.id, i)}>🗑</button>
                  {:else}
                    <label class="mini attach" title="Attach a PDF chart or lyrics"><span aria-hidden="true">PDF</span>
                      <input type="file" accept="application/pdf,.pdf" class="sr" aria-label="Attach a PDF to {songName(it)}" data-testid="sl-pdf-input" onchange={(e) => { const f = e.currentTarget.files?.[0]; e.currentTarget.value = ""; if (f) void store.attachSetlistPdf(list.id, i, f); }} />
                    </label>
                  {/if}
                  <button type="button" class="mini" aria-label="Open the note for {songName(it)} large" title="Edit the note full size" data-testid="sl-note-expand" onclick={() => (big = i)}>⤢</button>
                  <button type="button" class="mini" aria-label="Move {songName(it)} up" disabled={i === 0} onclick={() => store.moveInSetlist(list.id, i, i - 1)}>↑</button>
                  <button type="button" class="mini" aria-label="Move {songName(it)} down" disabled={i === list.items.length - 1} onclick={() => store.moveInSetlist(list.id, i, i + 1)}>↓</button>
                  <button type="button" class="mini" aria-label="Remove {songName(it)}" data-testid="sl-remove" onclick={() => store.removeFromSetlist(list.id, i)}>×</button>
                </li>
              {:else}
                <li class="muted">Empty. Add presets below.</li>
              {/each}
            </ol>
            <div class="bar">
              <select aria-label="Preset to add" data-testid="sl-pick" bind:value={pick}>
                <option value="">Choose a preset…</option>
                {#each presets as p (p.index)}<option value={p.name}>{presetLabel(p.index, store.footswitches)} {p.name}</option>{/each}
              </select>
              <button type="button" class="pill-btn" disabled={!pick} data-testid="sl-add" onclick={addToList}>Add</button>
            </div>
            <p class="muted small">In Live mode the setlist steps with the arrows and shows each song's note; the Notes view shows it full screen, large enough for lyrics or a chart. The pedal's own footswitches keep working as before.</p>
          {/if}
        {/if}
      </div>
    </div>
  </div>
{/if}
  {#if sheet.open && bigItem && list}
    <div class="bigscrim" data-testid="note-editor">
      <div class="bigbox" role="dialog" aria-modal="true" aria-label="Note for {songName(bigItem)}">
        <header>
          <h2>{songName(bigItem)}</h2>
          <span class="muted small">{bigItem.preset} · {bigItem.note.length} of {SONG_NOTE_MAX}</span>
          <span class="grow"></span>
          <button type="button" class="pill-btn primary" data-testid="note-editor-done" onclick={() => (big = null)}>Done</button>
        </header>
        <!-- svelte-ignore a11y_autofocus -->
        <textarea class="bigta" autofocus aria-label="Note text" placeholder="Lyrics, chords, a chart, cues…" maxlength={SONG_NOTE_MAX} value={bigItem.note} data-testid="note-editor-text" oninput={(e) => store.setSetlistNote(list.id, big!, e.currentTarget.value)}></textarea>
      </div>
    </div>
  {/if}


{#snippet diffTable(d: SnapshotDiff | null, aLabel: string, bLabel: string, showChain = false)}
  {@const all = rows(d)}
  <div class="diff" data-testid="ls-diff">
    {#if !d || (!all.length && !d.chainChanged)}
      <p class="muted" data-testid="ls-nodiff">No differences.</p>
    {:else}
      {#if d.chainChanged}<p class="chg" data-testid="ls-chain-changed">The signal chain differs.</p>{/if}
      <table>
        <thead><tr><th>Parameter</th><th>{aLabel}</th><th>{bLabel}</th></tr></thead>
        <tbody>
          {#each all.slice(0, MAX_ROWS) as r (r.path)}<tr data-testid="ls-diffrow"><td>{r.label}</td><td>{fmt(r.a)}</td><td>{fmt(r.b)}</td></tr>{/each}
        </tbody>
      </table>
      {#if all.length > MAX_ROWS}<p class="muted small">…and {all.length - MAX_ROWS} more.</p>{/if}
    {/if}
  </div>
{/snippet}

<style>
  .scrim { position: fixed; inset: 0; z-index: 30; background: rgba(0, 0, 0, 0.55); display: grid; place-items: center; }
  .sheet { width: min(820px, 96vw); height: min(700px, 94vh); display: flex; flex-direction: column; border-radius: 14px; background: var(--color-surface); border: 1px solid var(--color-track); box-shadow: 0 20px 60px rgba(0, 0, 0, 0.65); overflow: hidden; }
  header { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 16px; padding: 12px 16px; border-bottom: 1px solid var(--color-separator); }
  h2 { font-size: 17px; margin: 0; }
  .tabs { display: flex; gap: 4px; flex: 1 1 auto; }
  .tabs button { min-height: 36px; padding: 0 12px; border-radius: var(--radius-control); background: transparent; color: var(--muted); white-space: nowrap; }
  .tabs button.on { background: var(--fill); color: var(--color-text); font-weight: 600; }
  .x { width: var(--size-touch); height: var(--size-touch); font-size: 22px; border-radius: 10px; margin-left: auto; }
  .err { margin: 0; padding: 10px 16px; background: color-mix(in srgb, var(--color-danger) 18%, transparent); }
  .content { flex: 1; overflow-y: auto; padding: 14px 16px 18px; }
  .bar { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 10px; margin-bottom: 10px; }
  .grow { flex: 1; }
  .muted { color: var(--muted); } .small { font-size: 12px; }
  .warn { color: var(--color-warning); margin: 4px 0; }
  .items, .songs { list-style: none; margin: 0; padding: 0; }
  .items > li { padding: 10px 0; border-bottom: 1px solid var(--color-separator); display: flex; flex-direction: column; gap: 6px; }
  .head { display: flex; gap: 10px; align-items: baseline; }
  .name { font-weight: 600; }
  .acts { display: flex; flex-wrap: wrap; gap: 6px; }
  .danger { background: var(--color-danger); color: var(--color-white); }
  input:not([type="checkbox"]), select { height: 34px; border-radius: var(--radius-control); border: 0; background: var(--fill); color: var(--color-text); font: inherit; padding: 0 10px; min-width: 0; }
  .note, .snote { width: 100%; }
  .report { padding: 10px 12px; border-radius: 10px; background: var(--fill); margin: 8px 0; display: flex; flex-direction: column; gap: 6px; align-items: flex-start; }
  .report ul { margin: 4px 0 0 18px; padding: 0; font-size: 12px; }
  .diff table { width: 100%; border-collapse: collapse; font-size: 13px; margin-top: 6px; }
  .diff th { text-align: left; color: var(--muted); font-weight: 500; padding: 4px 6px; }
  .diff td { padding: 4px 6px; border-top: 1px solid var(--color-separator); font-variant-numeric: tabular-nums; }
  .chg { margin: 6px 0; font-weight: 600; }
  .inline { display: flex; align-items: center; gap: 6px; font-size: 13px; }
  .rename { flex: 1 1 140px; }
  .songs li { display: flex; align-items: center; gap: 8px; min-height: 48px; border-bottom: 1px solid var(--color-separator); flex-wrap: wrap; }
  .n { width: 22px; color: var(--muted); text-align: right; }
  .sn { font-weight: 600; flex: 1 1 160px; min-width: 0; }
  .sn { display: flex; flex-direction: column; gap: 2px; }
  .sn .song { width: 100%; font-weight: 600; }
  .pn { color: var(--muted); font-weight: 400; }
  .sn.gone .pn { color: var(--color-text-tertiary); text-decoration: line-through; }
  .bigscrim { position: fixed; inset: 0; z-index: 40; background: var(--color-bg); display: flex; }
  .bigbox { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 10px; padding: 14px 18px; }
  .bigbox header { display: flex; align-items: center; gap: 12px; }
  .bigbox h2 { margin: 0; font-size: 18px; }
  .bigta { flex: 1; min-height: 0; width: 100%; box-sizing: border-box; resize: none; font: inherit; font-size: 20px; line-height: 1.45; padding: 14px; border-radius: 12px; }
  .snote { flex: 2 1 200px; width: auto; resize: vertical; min-height: 36px; max-height: 40vh; font: inherit; }
  .mini { width: 32px; height: 32px; border-radius: 8px; background: var(--fill); }
  .mini:disabled { opacity: 0.35; }
  .sr { position: absolute; width: 1px; height: 1px; overflow: hidden; opacity: 0; }
  .attach { position: relative; cursor: pointer; }
  .pdf { font-size: 12px; opacity: 0.8; white-space: nowrap; }
</style>
