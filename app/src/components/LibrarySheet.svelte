<script lang="ts">
  import { store } from "../lib/store.svelte";
  import { librarySheet as sheet, type LibraryTab } from "../lib/librarysheet.svelte";
  import { hardwareBlock } from "../lib/policy";
  import { SONG_NOTE_MAX, parseImport, songName } from "../lib/library";
  import { SETLIST_MAX_BYTES } from "../lib/transfer";
  import { readZip } from "../lib/zip";
  import { missingModels, type DiffRow, type SnapshotDiff } from "../lib/snapshot";
  import TemplatesPane from "./TemplatesPane.svelte";
  import ModelManager from "./ModelManager.svelte";
  import { models } from "../lib/models.svelte";
  import { currentPreset, presetLabel, presetList } from "../lib/model";
import { t, tn } from "../lib/i18n.svelte";

  /** Effects (templates) is a development feature until recalling is confirmed on a pedal. */
  const TABS = $derived<[LibraryTab, string][]>([["library", t("library.tab.snapshots")], ["changes", t("library.tab.changes")], ["setlists", t("library.tab.setlists")], ["models", t("library.mm.title")], ["tone3000", "TONE3000"], ...(store.devMode ? [["templates", t("library.tab.effects")] as [LibraryTab, string]] : [])]);
  const MAX_ROWS = 60;
  const fail = (e: unknown) => (sheet.error = e instanceof Error ? e.message : String(e));
  const fmt = (v: unknown) => (v === undefined ? "–" : typeof v === "number" ? String(Math.round(v * 1000) / 1000) : String(v));
  const day = (iso: string) => (iso ? iso.slice(0, 10) : "");

  const applyBlock = $derived.by(() => { void store.rev; return hardwareBlock(store.source, "presetImport") ?? (store.editing ? null : t("library.needEditing")); });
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
        if (f.size > 100_000_000) throw new Error(t("library.fileTooLarge", { name: f.name }));
        if (/\.zip$/i.test(f.name)) {
          // Every .json inside is a preset file or a backup; the ones that are not are counted, not fatal.
          const z = await readZip(new Uint8Array(await f.arrayBuffer()), (n) => /\.json$/i.test(n));
          let bad = z.skipped.length, found = 0;
          for (const e of z.entries) {
            try { added += store.addToLibrary(parseImport(new TextDecoder().decode(e.data))).length; found++; } catch { bad++; }
          }
          if (!found && !bad) fail(t("library.zipNone", { zip: f.name }));
          else if (bad) fail(t("library.zipSkipped", { n: bad, zip: f.name }));
        } else {
          added += store.addToLibrary(parseImport(await f.text())).length;
        }
      } catch (err) { fail(err); }
    }
    if (added) store.notice = tn("library.snapshotsAdded", added);
    if (store.libraryError) sheet.error = store.libraryError;
  }
  let slFile = $state<HTMLInputElement>();
  async function readSetlists(e: Event & { currentTarget: HTMLInputElement }) {
    const files = [...(e.currentTarget.files ?? [])];
    e.currentTarget.value = "";
    sheet.error = "";
    for (const f of files) {
      try {
        if (f.size > SETLIST_MAX_BYTES) throw new Error(t("library.fileTooLarge", { name: f.name }));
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
    if (!e) sheet.error = store.libraryError || t("library.nothingToKeep");
    else store.notice = t("library.kept", { name: e.snapshot.name });
  }
  const rows = (d: SnapshotDiff | null): DiffRow[] => (d ? [...d.models, ...d.rows] : []);
  const addToList = () => { if (list && pick) store.addToSetlist(list.id, pick); };
  function createList() {
    const id = store.createSetlist(newName);
    listId = id;
    newName = "";
  }
</script>

<svelte:window onkeydown={(e) => { if (sheet.open && sheet.tab !== "models" && sheet.tab !== "tone3000" && e.key === "Escape") { e.preventDefault(); if (big !== null) big = null; else sheet.close(); } }} />

{#if sheet.open && (store.tree || sheet.tab === "models")}
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
  <div class="scrim" data-testid="library-scrim" onclick={(e) => { if (e.target === e.currentTarget) sheet.close(); }}>
    <div class="sheet" class:wide={sheet.tab === "models" || sheet.tab === "tone3000"} role="dialog" aria-modal="true" aria-labelledby="ls-title" data-testid="library-sheet">
      <header>
        <h2 id="ls-title">{t("library.title")}</h2>
        <div class="tabs" role="tablist">
          {#each TABS as [k, l] (k)}
            <button type="button" role="tab" aria-selected={sheet.tab === k} class:on={sheet.tab === k} data-testid="ls-tab-{k}" onclick={() => { if (k === "models") void models.show("library"); else if (k === "tone3000") void models.show("tone3000"); else { sheet.tab = k; sheet.error = ""; } }}>{l}</button>
          {/each}
        </div>
        <button type="button" class="x" aria-label={t("library.close")} data-testid="ls-close" onclick={() => sheet.close()}>×</button>
      </header>
      {#if sheet.error}<p class="err" role="alert" data-testid="ls-error">{sheet.error}</p>{/if}

      <div class="content">
        {#if sheet.tab === "library"}
          <div class="bar">
            <button type="button" class="pill-btn primary" data-testid="ls-keep" onclick={keep}>{t("library.keepCurrent")}</button>
            <button type="button" class="pill-btn" data-testid="ls-import" onclick={() => fileInput?.click()}>{t("library.importFile")}</button>
            <input bind:this={fileInput} type="file" accept=".json,.zip,application/json,application/zip" multiple hidden data-testid="ls-file" onchange={readFile} />
            <span class="grow"></span>
            <span class="muted small" data-testid="ls-count">{t("library.ofTotal", { n: store.library.length, total: store.libraryLimit })}</span>
          </div>
          <p class="muted small">{t("library.snapshotHelp")}</p>
          {#if store.applyReport}
            {@const r = store.applyReport}
            <div class="report" data-testid="ls-report">
              <b>{t("library.appliedHead", { name: r.name })}</b>{tn(r.chain ? "library.appliedBodyChain" : "library.appliedBody", r.applied)}
              {#if r.skipped.length}
                <details><summary>{t("library.skippedCount", { count: r.skipped.length })}</summary><ul>{#each r.skipped as k, i (i)}<li>{k.label}: {k.why}</li>{/each}</ul></details>
              {/if}
              <button type="button" class="pill-btn" onclick={() => (store.applyReport = null)}>{t("library.dismiss")}</button>
            </div>
          {/if}
          <ul class="items" data-testid="ls-items">
            {#each store.library as e (e.id)}
              {@const miss = missingModels(store.tree!, e.snapshot)}
              <li data-testid="ls-item">
                <div class="head">
                  <span class="name">{e.snapshot.name}</span>
                  <span class="muted small">{day(e.added)}{e.snapshot.firmware ? ` · ${t("library.firmwareInfo", { version: e.snapshot.firmware })}` : ""}</span>
                </div>
                <input class="note" aria-label={t("library.noteFor", { name: e.snapshot.name })} placeholder={t("library.note")} maxlength="500" value={e.note} data-testid="ls-note" onchange={(ev) => store.setLibraryNote(e.id, ev.currentTarget.value)} />
                {#if miss.length}<p class="warn small" data-testid="ls-missing">{tn("library.missing", miss.length, { list: miss.map((m) => m.name).join(", ") })}</p>{/if}
                <div class="acts">
                  <button type="button" class="pill-btn" aria-pressed={sheet.compareId === e.id} data-testid="ls-compare" onclick={() => (sheet.compareId = sheet.compareId === e.id ? null : e.id)}>{t("library.compare")}</button>
                  <button type="button" class="pill-btn" disabled={!!applyBlock} title={applyBlock ?? t("library.applyTip")} data-testid="ls-apply" onclick={() => store.applySnapshot(e.snapshot)}>{t("library.applyToPreset")}</button>
                  <button type="button" class="pill-btn" disabled={!!applyBlock} title={applyBlock ?? t("library.createTip")} data-testid="ls-new" onclick={() => store.importAsNew(e.snapshot)}>{t("library.createPreset")}</button>
                  <button type="button" class="pill-btn" data-testid="ls-export" onclick={() => store.exportSnapshot(e.snapshot).catch(fail)}>{t("library.export")}</button>
                  {#if sheet.confirmDelete === e.id}
                    <button type="button" class="pill-btn danger" data-testid="ls-delete-yes" onclick={() => { store.removeFromLibrary(e.id); sheet.confirmDelete = null; if (sheet.compareId === e.id) sheet.compareId = null; }}>{t("library.delete")}</button>
                    <button type="button" class="pill-btn" onclick={() => (sheet.confirmDelete = null)}>{t("library.keep")}</button>
                  {:else}
                    <button type="button" class="pill-btn" aria-label={t("library.deleteName", { name: e.snapshot.name })} data-testid="ls-delete" onclick={() => (sheet.confirmDelete = e.id)}>{t("library.delete")}</button>
                  {/if}
                </div>
                {#if cmp && cmp.entry.id === e.id}
                  {@render diffTable(cmp.diff, t("library.colNow"), t("library.colSnapshot"))}
                {/if}
              </li>
            {:else}
              <li class="muted" data-testid="ls-empty">{t("library.emptyKept")}</li>
            {/each}
          </ul>
          {#if applyBlock && hardwareBlock(store.source, "presetImport")}<p class="muted small" data-testid="ls-blocked">{hardwareBlock(store.source, "presetImport")}</p>{/if}

        {:else if sheet.tab === "models" || sheet.tab === "tone3000"}
          <ModelManager />
        {:else if sheet.tab === "templates" && store.devMode}
          <TemplatesPane />
        {:else if sheet.tab === "changes"}
          <div class="bar">
            <span data-testid="ls-changes-title"><b>{currentPreset(store.tree!)}</b>: {store.dirty ? t("library.changesEdited") : t("library.changesSame")}</span>
            <span class="grow"></span>
            <button type="button" class="pill-btn" data-testid="ls-ab" disabled={!store.dirty && !store.compare} onclick={() => store.toggleCompare()}>{store.compare === "saved" ? t("library.showMyEdits") : store.compare === "edited" ? t("library.showSaved") : t("library.compareAB")}</button>
          </div>
          <p class="muted small">{t("library.changesHelp")}</p>
          {@render diffTable(saved, t("library.colSaved"), t("library.colNow"), true)}

        {:else}
          <div class="bar">
            <select aria-label={t("library.setlist")} data-testid="sl-select" value={list?.id ?? ""} onchange={(e) => (listId = e.currentTarget.value || null)}>
              {#each lists as l (l.id)}<option value={l.id}>{store.setlists.active === l.id ? t("library.setlistInLive", { name: l.name }) : l.name}</option>{:else}<option value="">{t("library.noSetlists")}</option>{/each}
            </select>
            {#if list}
              <label class="inline"><input type="checkbox" checked={store.setlists.active === list.id} data-testid="sl-active" onchange={(e) => store.setActiveSetlist(e.currentTarget.checked ? list.id : null)} /> {t("library.useInLive")}</label>
              <input class="rename" aria-label={t("library.setlistName")} value={list.name} maxlength="60" data-testid="sl-name" onchange={(e) => store.renameSetlist(list.id, e.currentTarget.value)} />
              <button type="button" class="pill-btn" data-testid="sl-delete" onclick={() => store.deleteSetlist(list.id)}>{t("library.deleteSetlist")}</button>
            {/if}
          </div>
          <form class="bar" onsubmit={(e) => { e.preventDefault(); createList(); }}>
            <input placeholder={t("library.newSetlistName")} aria-label={t("library.newSetlistName")} maxlength="60" bind:value={newName} data-testid="sl-new-name" />
            <button type="submit" class="pill-btn primary" data-testid="sl-create">{t("library.create")}</button>
            <button type="button" class="pill-btn" data-testid="sl-import" onclick={() => slFile?.click()}>{t("library.importShort")}</button>
            <input bind:this={slFile} type="file" accept=".json,application/json" multiple hidden data-testid="sl-file" onchange={readSetlists} />
            {#if list}<button type="button" class="pill-btn" data-testid="sl-export" onclick={() => exportSetlists([list.id])}>{t("library.exportThis")}</button>{/if}
            {#if lists.length > 1}<button type="button" class="pill-btn" data-testid="sl-export-all" onclick={() => exportSetlists()}>{t("library.exportAll")}</button>{/if}
          </form>
          {#if list}
            <ol class="songs" data-testid="sl-items">
              {#each list.items as it, i (i)}
                {@const exists = presets.some((p) => p.name === it.preset)}
                <li data-testid="sl-item">
                  <span class="n">{i + 1}</span>
                  <span class="sn" class:gone={!exists}>
                    <input class="song" aria-label={t("library.songNameFor", { preset: it.preset })} placeholder={t("library.songName")} maxlength="60" value={it.song} data-testid="sl-song" onchange={(e) => store.setSetlistSong(list.id, i, e.currentTarget.value)} />
                    <span class="small pn">{exists ? it.preset : t("library.presetMissing", { preset: it.preset })}</span>
                  </span>
                  <textarea class="snote" rows="2" aria-label={t("library.noteFor", { name: songName(it) })} placeholder={t("library.notesPlaceholder")} maxlength={SONG_NOTE_MAX} value={it.note} data-testid="sl-note" onchange={(e) => store.setSetlistNote(list.id, i, e.currentTarget.value)}></textarea>
                  {#if it.pdf}
                    <span class="pdf" data-testid="sl-pdf-name" title={it.pdf.name}>{t("library.pdfName", { name: it.pdf.name.slice(0, 24) })}</span>
                    <button type="button" class="mini" aria-label={t("library.removePdf", { song: songName(it) })} data-testid="sl-pdf-remove" onclick={() => store.removeSetlistPdf(list.id, i)}>🗑</button>
                  {:else}
                    <label class="mini attach" title={t("library.attachPdfTip")}><span aria-hidden="true">PDF</span>
                      <input type="file" accept="application/pdf,.pdf" class="sr" aria-label={t("library.attachPdfLabel", { song: songName(it) })} data-testid="sl-pdf-input" onchange={(e) => { const f = e.currentTarget.files?.[0]; e.currentTarget.value = ""; if (f) void store.attachSetlistPdf(list.id, i, f); }} />
                    </label>
                  {/if}
                  <button type="button" class="mini" aria-label={t("library.openNoteLarge", { song: songName(it) })} title={t("library.editNoteTip")} data-testid="sl-note-expand" onclick={() => (big = i)}>⤢</button>
                  <button type="button" class="mini" aria-label={t("library.moveUp", { song: songName(it) })} disabled={i === 0} onclick={() => store.moveInSetlist(list.id, i, i - 1)}>↑</button>
                  <button type="button" class="mini" aria-label={t("library.moveDown", { song: songName(it) })} disabled={i === list.items.length - 1} onclick={() => store.moveInSetlist(list.id, i, i + 1)}>↓</button>
                  <button type="button" class="mini" aria-label={t("library.removeSong", { song: songName(it) })} data-testid="sl-remove" onclick={() => store.removeFromSetlist(list.id, i)}>×</button>
                </li>
              {:else}
                <li class="muted">{t("library.emptyList")}</li>
              {/each}
            </ol>
            <div class="bar">
              <select aria-label={t("library.presetToAdd")} data-testid="sl-pick" bind:value={pick}>
                <option value="">{t("library.choosePreset")}</option>
                {#each presets as p (p.index)}<option value={p.name}>{presetLabel(p.index, store.footswitches)} {p.name}</option>{/each}
              </select>
              <button type="button" class="pill-btn" disabled={!pick} data-testid="sl-add" onclick={addToList}>{t("library.add")}</button>
            </div>
            <p class="muted small">{t("library.setlistHelp")}</p>
          {/if}
        {/if}
      </div>
    </div>
  </div>
{/if}
  {#if sheet.open && bigItem && list}
    <div class="bigscrim" data-testid="note-editor">
      <div class="bigbox" role="dialog" aria-modal="true" aria-label={t("library.noteFor", { name: songName(bigItem) })}>
        <header>
          <h2>{songName(bigItem)}</h2>
          <span class="muted small">{bigItem.preset} · {t("library.ofTotal", { n: bigItem.note.length, total: SONG_NOTE_MAX })}</span>
          <span class="grow"></span>
          <button type="button" class="pill-btn primary" data-testid="note-editor-done" onclick={() => (big = null)}>{t("library.done")}</button>
        </header>
        <!-- svelte-ignore a11y_autofocus -->
        <textarea class="bigta" autofocus aria-label={t("library.noteText")} placeholder={t("library.lyricsPlaceholder")} maxlength={SONG_NOTE_MAX} value={bigItem.note} data-testid="note-editor-text" oninput={(e) => store.setSetlistNote(list.id, big!, e.currentTarget.value)}></textarea>
      </div>
    </div>
  {/if}


{#snippet diffTable(d: SnapshotDiff | null, aLabel: string, bLabel: string, showChain = false)}
  {@const all = rows(d)}
  <div class="diff" data-testid="ls-diff">
    {#if !d || (!all.length && !d.chainChanged)}
      <p class="muted" data-testid="ls-nodiff">{t("library.noDiff")}</p>
    {:else}
      {#if d.chainChanged}<p class="chg" data-testid="ls-chain-changed">{t("library.chainDiffers")}</p>{/if}
      <table>
        <thead><tr><th>{t("library.colParameter")}</th><th>{aLabel}</th><th>{bLabel}</th></tr></thead>
        <tbody>
          {#each all.slice(0, MAX_ROWS) as r (r.path)}<tr data-testid="ls-diffrow"><td>{r.label}</td><td>{fmt(r.a)}</td><td>{fmt(r.b)}</td></tr>{/each}
        </tbody>
      </table>
      {#if all.length > MAX_ROWS}<p class="muted small">{t("library.moreRows", { n: all.length - MAX_ROWS })}</p>{/if}
    {/if}
  </div>
{/snippet}

<style>
  .scrim { position: fixed; inset: 0; z-index: 30; background: rgba(0, 0, 0, 0.55); display: grid; place-items: center; }
  .sheet { width: min(820px, 96vw); height: min(700px, 94vh); display: flex; flex-direction: column; border-radius: 14px; background: var(--color-surface); border: 1px solid var(--color-track); box-shadow: 0 20px 60px rgba(0, 0, 0, 0.65); overflow: hidden; }
  .sheet.wide { width: min(1120px, 96vw); }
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
