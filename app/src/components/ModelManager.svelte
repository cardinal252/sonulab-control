<script lang="ts">
  import { store } from "../lib/store.svelte";
  import { models } from "../lib/models.svelte";
  import { creatorName, fmtBytes, formatLabel, gearLabel, licenseLabel, openLibraryFolder, openUrl, usable, type LibraryItem, type T3kTone } from "../lib/tone3000";
  import type { ListTab } from "../lib/tone3000";
  import { hardwareBlock } from "../lib/policy";
  import { isModelPicker } from "../lib/model";
  import { pathLabel } from "../lib/snapshot";
  import { t } from "../lib/i18n.svelte";

  const LISTS = $derived<[ListTab, string][]>([["favorites", t("library.mm.favorites")], ["created", t("library.mm.created")], ["downloaded", t("library.mm.downloaded")]]);
  const PEDAL_LISTS = $derived([["root\\nam_amp", t("library.mm.ampModels")], ["root\\nam_drive", t("library.mm.driveModels")], ["root\\ir_list", t("library.mm.irs")]] as const);

  const pedal = $derived.by(() => {
    void store.rev;
    return PEDAL_LISTS.map(([path, label]) => {
      const v = store.tree?.get(path)?.value;
      const slots = Array.isArray(v) ? (v as unknown[]).map((x) => String(x ?? "")) : [];
      return { label, slots, used: slots.filter(Boolean) };
    });
  });
  /** Why sending an IR to the pedal is not possible right now, or null. */
  const sendBlock = $derived.by(() => {
    void store.rev;
    const needEditing = store.editing ? null : t("library.needEditing");
    return { irs: hardwareBlock(store.source, "irUpload") ?? needEditing, models: hardwareBlock(store.source, "modelUpload") ?? needEditing };
  });
  /** Why renaming, deleting or reordering what is on the pedal is not possible right now, or null. */
  const editBlockFor = (list: string) => {
    void store.rev;
    return hardwareBlock(store.source, "modelEdit", list) ?? (store.editing ? null : t("library.needEditing"));
  };
  /** The editor's pickers (amp model, drive, cab IR…) that choose from each pedal list, by list path. */
  const pickers = $derived.by(() => {
    void store.rev;
    const out: Record<string, { path: string; label: string; value: string }[]> = {};
    for (const [path] of PEDAL_LISTS) out[path] = [];
    if (!store.tree) return out;
    for (const n of store.tree.nodes.values()) {
      if (isModelPicker(n) && out[n.meta.ref]) out[n.meta.ref].push({ path: n.path, label: pathLabel(store.tree, n.path), value: String(n.value ?? "") });
    }
    return out;
  });
  /** The pedal slot a dragged file is over. */
  let over = $state("");
  let useTarget = $state<Record<string, string>>({});
  const targetFor = (list: string) => (pickers[list] ?? []).find((x) => x.path === useTarget[list]) ?? (pickers[list] ?? [])[0];
  const user = $derived(models.status?.user);
  const handle = $derived(user ? user.display_name || user.username || "" : "");
  /** "2.3 MB · by Creator · CC BY · standard · A1", or "… · added by you" for a file the user put there. */
  const fileInfo = (i: LibraryItem) => {
    const m = i.meta;
    return (m
      ? [fmtBytes(i.bytes), m.creator ? t("library.mm.byCreator", { name: m.creator }) : "", licenseLabel(m.license), m.size ?? "", m.architecture ? `A${m.architecture}` : ""]
      : [fmtBytes(i.bytes), t("library.mm.byYou")]
    ).filter(Boolean).join(" · ");
  };
  const cardImg = (t: T3kTone) => t.images?.[0] ?? null;
  const fail = (e: unknown) => (models.error = e instanceof Error ? e.message : String(e));
</script>

<svelte:window onkeydown={(e) => { if (models.open && e.key === "Escape") { e.preventDefault(); models.detail ? models.back() : models.close(); } }} />

{#if models.open}
  <div class="mm" data-testid="models-sheet">
      {#if models.error}<p class="err" role="alert" data-testid="mm-error">{models.error}</p>{/if}

      <div class="content">
        {#if models.tab === "tone3000"}
          {#if !models.status}
            <p class="muted">{t("library.mm.loading")}</p>
          {:else if !models.status.configured}
            <div class="splash" data-testid="mm-unconfigured">
              <div class="brand">TONE3000</div>
              <p>{t("library.mm.unconfigured")}</p>
              <p class="muted">{t("library.mm.unconfiguredHint")}</p>
            </div>
          {:else if !models.status.signedIn}
            <div class="splash" data-testid="mm-splash">
              <div class="brand">TONE3000</div>
              <p>{t("library.mm.splash")}</p>
              {#if models.waiting}
                <p class="muted" data-testid="mm-waiting">{t("library.mm.waiting")}</p>
                <button type="button" class="pill-btn" data-testid="mm-cancel" onclick={() => models.cancelSignIn()}>{t("library.mm.cancel")}</button>
              {:else}
                <button type="button" class="pill-btn primary go" data-testid="mm-continue" onclick={() => models.continueSignIn()}>{t("library.mm.continue")}</button>
                <p class="muted small">{t("library.mm.signInHint")}</p>
              {/if}
            </div>
          {:else if models.detail}
            {@const d = models.detail}
            <div class="detail" data-testid="mm-detail">
              <button type="button" class="pill-btn" data-testid="mm-back" onclick={() => models.back()}>{t("library.mm.back")}</button>
              <div class="dhead">
                {#if cardImg(d.tone)}<img class="dimg" src={cardImg(d.tone)} alt="" />{:else}<div class="dimg ph" aria-hidden="true"></div>{/if}
                <div class="dinfo">
                  <h3 data-testid="mm-title">{d.tone.title}</h3>
                  <p class="tags"><span>{gearLabel(d.tone.gear, d.tone.format)}</span><span>{formatLabel(d.tone.format)}</span>{#if licenseLabel(d.tone.license)}<span data-testid="mm-license">{licenseLabel(d.tone.license)}</span>{/if}</p>
                  <p class="muted">{t("library.mm.by")} <button type="button" class="link" data-testid="mm-creator" onclick={() => openUrl(d.tone.user.url).catch(fail)}>@{creatorName(d.tone.user)}</button> · <button type="button" class="link" onclick={() => openUrl(d.tone.url).catch(fail)}>{t("library.mm.viewOn")}</button></p>
                  {#if d.tone.description}<p class="desc">{d.tone.description}</p>{/if}
                </div>
              </div>
              {#if !usable(d.tone.format)}
                <p class="note">{t("library.mm.cannotSave", { format: formatLabel(d.tone.format) })}</p>
              {/if}
              <ul class="mlist" data-testid="mm-models">
                {#each d.models as m (m.id)}
                  <li>
                    <span class="mn">{m.name}</span>
                    <span class="muted small">{m.size}{m.architecture ? ` · A${m.architecture}` : ""}</span>
                    {#if models.inLibrary(m) || models.dl[m.id] === "done"}
                      <span class="saved" data-testid="mm-saved">{t("library.mm.saved")}</span>
                    {:else}
                      <button type="button" class="pill-btn primary" disabled={!usable(d.tone.format) || models.dl[m.id] === "busy"} data-testid="mm-download" onclick={() => models.download(m)}>{models.dl[m.id] === "busy" ? t("library.mm.downloading") : t("library.mm.download")}</button>
                    {/if}
                  </li>
                {:else}
                  <li class="muted">{t("library.mm.noModels")}</li>
                {/each}
              </ul>
            </div>
          {:else}
            <div class="bar">
              <span class="who" data-testid="mm-user">{#if user?.avatar_url}<img src={user.avatar_url} alt="" />{/if}@{handle}</span>
              <span class="grow"></span>
              <button type="button" class="pill-btn" data-testid="mm-signout" onclick={() => models.signOut()}>{t("library.mm.signOut")}</button>
            </div>
            <div class="browse">
              <button type="button" class="pill-btn primary" disabled={models.waiting} data-testid="mm-browse" onclick={() => models.browse()}>{models.waiting ? t("library.mm.waitingBrowser") : t("library.mm.browse")}</button>
              <label class="f"><span>{t("library.mm.show")}</span>
                <select bind:value={models.format} data-testid="mm-format" aria-label={t("library.mm.format")}>
                  <option value="">{t("library.mm.namAndIrs")}</option><option value="nam">{t("library.mm.namModels")}</option><option value="ir">{t("library.mm.irs")}</option>
                </select></label>
              <label class="f"><span>{t("library.mm.arch")}</span>
                <select bind:value={models.architecture} data-testid="mm-arch" aria-label={t("library.mm.arch")}>
                  <option value="1">A1</option><option value="2">A2</option><option value="custom">{t("library.mm.custom")}</option>
                </select></label>
              {#if models.waiting}<button type="button" class="pill-btn" data-testid="mm-cancel" onclick={() => models.cancelSignIn()}>{t("library.mm.cancel")}</button>{/if}
            </div>
            <p class="muted small">{t("library.mm.archHint")}</p>
            <div class="lists" role="tablist">
              {#each LISTS as [k, l] (k)}
                <button type="button" role="tab" aria-selected={models.list === k} class:on={models.list === k} data-testid="mm-list-{k}" onclick={() => models.setList(k)}>{l}</button>
              {/each}
              <input type="search" placeholder={t("library.mm.searchTones")} aria-label={t("library.mm.searchTones")} data-testid="mm-search" value={models.query} onchange={(e) => models.search(e.currentTarget.value)} />
            </div>
            <div class="grid" data-testid="mm-grid">
              {#each models.tones as tone (tone.id)}
                <button type="button" class="card" data-testid="mm-tone" onclick={() => models.openTone(tone.id)}>
                  {#if cardImg(tone)}<img src={cardImg(tone)} alt="" loading="lazy" />{:else}<div class="ph" aria-hidden="true"></div>{/if}
                  <span class="ct">{tone.title}</span>
                  <span class="tags"><span>{gearLabel(tone.gear, tone.format)}</span><span>{formatLabel(tone.format)}</span></span>
                  <span class="muted small">@{creatorName(tone.user)}</span>
                </button>
              {:else}
                {#if !models.loading}<p class="muted">{t("library.mm.empty")}</p>{/if}
              {/each}
            </div>
            {#if models.page < models.totalPages}
              <button type="button" class="pill-btn more" disabled={models.loading} data-testid="mm-more" onclick={() => models.load(false)}>{models.loading ? t("library.mm.loading") : t("library.mm.more")}</button>
            {/if}
          {/if}
          {#if models.status?.configured}<p class="foot">{t("library.mm.poweredBy")} <b>TONE3000</b>. {t("library.mm.licenceNote")}</p>{/if}

        {:else}
          {@const kind = models.kind}
          {@const idx = kind === "amp" ? 0 : kind === "drive" ? 1 : 2}
          {@const p = pedal[idx]}
          {@const listPath = PEDAL_LISTS[idx][0]}
          {@const editBlock = editBlockFor(listPath)}
          {@const bkind = kind === "ir" ? "irs" : "models"}
          {@const files = models.filesFor(kind)}
          {@const cands = models.bulkCandidates(bkind)}
          {@const tg = targetFor(listPath)}
          {@const q = models.filter.trim().toLowerCase()}
          <div class="bar">
            <input type="search" class="libfilter grow" placeholder={t("library.mm.filterPlaceholder")} aria-label={t("library.mm.filterLabel")} data-testid="mm-filter" bind:value={models.filter} />
            <button type="button" class="pill-btn" data-testid="mm-import" disabled={models.importing} onclick={() => models.importFiles()}>{models.importing ? t("library.mm.importing") : t("library.mm.import")}</button>
            <button type="button" class="pill-btn" data-testid="mm-openfolder" onclick={() => openLibraryFolder().catch(fail)}>{t("library.mm.openFolder")}</button>
          </div>
          <p class="muted small libdir" data-testid="mm-libdir" title={models.status?.libraryDir ?? ""}>{models.status?.libraryDir ?? ""}</p>
          {#if models.importNote}<p class="muted small" role="status" data-testid="mm-import-note">{models.importNote}</p>{/if}
          <div class="tabs kinds" role="tablist" aria-label={t("library.mm.title")}>
            {#each pedal as pk, pi (pk.label)}
              {@const id = (["amp", "drive", "ir"] as const)[pi]}
              <button type="button" role="tab" aria-selected={kind === id} class:on={kind === id} data-testid="mm-kind-{id}" onclick={() => models.setKind(id)}>{pk.label} <span class="muted small">{pk.used.length}/{pk.slots.length || "–"}</span></button>
            {/each}
          </div>
          <p class="muted small" data-testid="mm-pedal-note">{t("library.mm.pedalNote")}</p>
          <div class="split">
            <section class="pane" data-testid="mm-pane-library" aria-label={t("library.mm.tabLibrary")}>
              <div class="sechead">
                <h3>{t("library.mm.tabLibrary")} <span class="muted small">{files.length}</span></h3>
                {#if models.selected.length}<button type="button" class="pill-btn" data-testid="mm-move-selected" onclick={() => models.startMove(models.selected.filter((id) => files.some((f) => f.id === id)))}>{t("library.mm.moveSelected", { n: models.selected.length })}</button>{/if}
                {#if store.tree && !(models.bulk && models.bulk.kind === bkind)}
                  {#if cands.length || sendBlock[bkind]}
                    <button type="button" class="pill-btn" disabled={!!sendBlock[bkind] || !cands.length || !!models.bulk} title={sendBlock[bkind] ?? undefined} data-testid="mm-bulk-start-{bkind}" onclick={() => models.startBulk(bkind, listPath)}>{models.hasPicked(bkind) ? t("library.mm.bulkSendSelected", { n: cands.length }) : t(bkind === "irs" ? "library.mm.bulkSend" : "library.mm.bulkSendModels", { n: cands.length })}</button>
                  {/if}
                {/if}
              </div>
              {#if models.bulk && models.bulk.kind === bkind}
                {@const b = models.bulk}
                <div class="sendform" data-testid="mm-bulk">
                  {#if !b.plan.length}
                    <p class="muted">{t(bkind === "irs" ? "library.mm.bulkNone" : "library.mm.bulkNoneModels")}</p>
                  {:else}
                    <p>{t(bkind === "irs" ? "library.mm.bulkAsk" : "library.mm.bulkAskModels", { n: b.plan.length })}{#if cands.length > b.plan.length} {t(bkind === "irs" ? "library.mm.bulkTooMany" : "library.mm.bulkTooManyModels", { n: cands.length - b.plan.length })}{/if}</p>
                    <button type="button" class="pill-btn primary" disabled={b.busy} data-testid="mm-bulk-go" onclick={() => models.sendBulk()}>{b.busy ? t("library.mm.bulkProgress", { done: b.done, total: b.plan.length }) : t(bkind === "irs" ? "library.mm.bulkGo" : "library.mm.bulkGoModels", { n: b.plan.length })}</button>
                  {/if}
                  <button type="button" class="pill-btn" disabled={b.busy} data-testid="mm-bulk-cancel" onclick={() => { models.bulk = null; }}>{t("library.mm.cancel")}</button>
                </div>
              {/if}
              {#if models.moveForm}
                {@const mf = models.moveForm}
                <div class="sendform" data-testid="mm-moveform">
                  <label class="f grow"><span>{t("library.mm.moveTo", { n: mf.ids.length })}</span><input type="text" list="mm-folders" maxlength="80" placeholder={t("library.mm.folderPlaceholder")} bind:value={mf.folder} data-testid="mm-move-folder" aria-label={t("library.mm.folderName")} onkeydown={(e) => { if (e.key === "Enter") models.moveNow(); }} /></label>
                  <datalist id="mm-folders">{#each models.foldersFor(kind) as fo (fo)}<option value={fo}></option>{/each}</datalist>
                  <button type="button" class="pill-btn primary" disabled={mf.busy} data-testid="mm-move-go" onclick={() => models.moveNow()}>{mf.folder.trim() ? t("library.mm.move") : t("library.mm.moveOut")}</button>
                  <button type="button" class="pill-btn" data-testid="mm-move-cancel" onclick={() => { models.moveForm = null; }}>{t("library.mm.cancel")}</button>
                </div>
              {/if}
              {#if files.length}<label class="selall selallrow"><input type="checkbox" checked={files.every((f) => models.isSelected(f.id))} onchange={() => models.selectAll(files)} data-testid="mm-select-all" /> {t("library.mm.selectAll")}</label>{/if}
              <ul class="files" data-testid="mm-files-{bkind}">
                {#each files as i, ix (i.id)}
                  {#if i.folder && (ix === 0 || files[ix - 1].folder !== i.folder)}
                    {@const fkey = `${bkind}/${i.folder}`}
                    <li class="folderhead" data-testid="mm-folder"><button type="button" aria-expanded={!models.closed.includes(fkey)} data-testid="mm-folder-toggle" onclick={() => models.toggleFolder(fkey)}><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">{#if models.closed.includes(fkey)}<path d="M9 6l6 6-6 6" />{:else}<path d="M6 9l6 6 6-6" />{/if}</svg> {i.folder} <span class="muted small">{files.filter((f) => f.folder === i.folder).length}</span></button></li>
                  {/if}
                  {#if !i.folder || !models.closed.includes(`${bkind}/${i.folder}`)}
                  {@const n = models.noteOf(i.id)}
                  {@const onPedal = models.onPedalAs(i.id)}
                <li data-testid="mm-file" draggable="true" class:dragging={models.dragId === i.id} ondragstart={(e) => { models.dragId = i.id; if (e.dataTransfer) { e.dataTransfer.effectAllowed = "copy"; e.dataTransfer.setData("text/plain", i.file); } }} ondragend={() => { models.dragId = null; over = ""; }}>
                  <input type="checkbox" class="sel" aria-label={t("library.mm.selectFile", { name: i.file })} checked={models.isSelected(i.id)} onchange={() => models.toggleSelect(i.id)} data-testid="mm-select" />
                  <div class="fn">
                    <div class="titlerow">
                      <span class="name" data-testid="mm-file-name">{models.displayName(i)}</span>
                    </div>
                    {#if onPedal}<span class="onpedal" data-testid="mm-onpedal">{t("library.mm.onPedalAs", { name: onPedal })}</span>{/if}
                    {#if n.tags.length || n.note}
                    <span class="tagrow">
                      {#each n.tags as tag (tag)}<button type="button" class="tag" aria-label={t("library.mm.filterBy", { tag })} onclick={() => { models.filter = tag; }}>{tag}</button>{/each}
                      {#if n.note}<span class="muted small notetext">{n.note}</span>{/if}
                    </span>
                    {/if}
                    {#if models.infoId === i.id}
                    <div class="infopanel" data-testid="mm-info">
                      <label class="f grow"><span>{t("library.mm.displayName")}</span><input type="text" maxlength="80" class="tagin" data-testid="mm-title" placeholder={i.meta?.title ?? i.file} value={n.title ?? ""} onchange={(e) => models.setTitle(i.id, e.currentTarget.value)} /></label>
                      <label class="f grow"><span>{t("library.mm.tagsLabel")}</span><input class="tagin" aria-label={t("library.mm.tagsFor", { file: i.file })} placeholder={t("library.mm.tagsPlaceholder")} data-testid="mm-tags" value={n.tags.join(", ")} onchange={(e) => models.setTags(i.id, e.currentTarget.value)} /></label>
                      <label class="f grow"><span>{t("library.note")}</span><input class="tagin" aria-label={t("library.noteFor", { name: i.file })} placeholder={t("library.note")} data-testid="mm-note" value={n.note} maxlength="300" onchange={(e) => models.setNote(i.id, e.currentTarget.value)} /></label>
                      <dl class="facts" data-testid="mm-facts">
                        <dt>{t("library.mm.factFile")}</dt><dd>{i.folder ? `${i.folder}/` : ""}{i.file}</dd>
                        <dt>{t("library.mm.factDetails")}</dt><dd data-testid="mm-file-info">{fileInfo(i)}</dd>
                      </dl>
                    </div>
                    {/if}
                  </div>
                  <button type="button" class="pill-btn ico" aria-pressed={models.infoId === i.id} title={t("library.mm.info")} aria-label={t("library.mm.infoName", { name: i.file })} data-testid="mm-info-toggle" onclick={() => { models.infoId = models.infoId === i.id ? null : i.id; }}><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M12 11v6M12 7.5v.01" /></svg></button>
                  {#if store.tree}
                    <button type="button" class="pill-btn ico" disabled={!!sendBlock[i.kind]} title={sendBlock[i.kind] ?? t("library.mm.sendToPedal")} aria-label={t("library.mm.sendToPedal")} data-testid="mm-send" onclick={() => models.startSend(i, listPath)}><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6" /></svg></button>
                  {/if}
                  <button type="button" class="pill-btn ico" title={t("library.mm.moveFile")} aria-label={t("library.mm.moveFileName", { name: i.file })} data-testid="mm-move" onclick={() => models.startMove([i.id])}><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /></svg></button>
                  {#if models.confirmDelete === i.id}
                    <button type="button" class="pill-btn danger" data-testid="mm-delete-yes" onclick={() => models.remove(i.id)}>{t("library.delete")}</button>
                    <button type="button" class="pill-btn" data-testid="mm-delete-no" onclick={() => { models.confirmDelete = null; }}>{t("library.keep")}</button>
                  {:else}
                    <button type="button" class="pill-btn ico" data-testid="mm-delete" title={t("library.delete")} aria-label={t("library.deleteName", { name: i.file })} onclick={() => { models.confirmDelete = i.id; }}><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" /></svg></button>
                  {/if}
                  {#if models.send && models.send.id === i.id}
                    {@const d = models.send}
                    {@const slots = models.emptySlots(d.list)}
                    <div class="sendform" data-testid="mm-sendform">
                      {#if i.kind === "models"}<label class="f"><span>{t("library.mm.whichList")}</span><select value={d.list} data-testid="mm-send-list" aria-label={t("library.mm.whichList")} onchange={(e) => models.setSendList(e.currentTarget.value)}><option value={"root\\nam_amp"}>{t("library.mm.ampModels")}</option><option value={"root\\nam_drive"}>{t("library.mm.driveModels")}</option></select></label>{/if}
                      {#if !slots.length}
                        <p class="muted">{t(i.kind === "irs" ? "library.mm.noSlots" : "library.mm.noSlotsModels")}</p>
                      {:else}
                        
                        <label class="f"><span>{t("library.mm.slot")}</span><select bind:value={d.slot} data-testid="mm-send-slot" aria-label={t("library.mm.irSlot")}>{#each slots as n (n)}<option value={n}>{n + 1}</option>{/each}</select></label>
                        <label class="f grow"><span>{t("library.mm.nameOnPedal")}</span><input type="text" maxlength="32" bind:value={d.name} data-testid="mm-send-name" aria-label={t("library.mm.nameOnPedal")} /></label>
                        {#if d.dup}<label class="f dup" data-testid="mm-dup"><span>{t("library.mm.alreadyOn", { name: d.dup })}</span><span class="chk"><input type="checkbox" bind:checked={d.force} data-testid="mm-send-again" /> {t("library.mm.sendAgain")}</span></label>{/if}
                        <button type="button" class="pill-btn primary" disabled={d.busy || !d.name.trim() || d.slot < 0 || (!!d.dup && !d.force)} data-testid="mm-send-go" onclick={() => models.sendNow()}>{d.busy ? t("library.mm.sending", { percent: Math.round(d.progress * 100) }) : t("library.mm.send")}</button>
                      {/if}
                      <button type="button" class="pill-btn" data-testid="mm-send-cancel" onclick={() => { models.send = null; }}>{t("library.mm.cancel")}</button>
                    </div>
                  {/if}
                </li>
                  {/if}
                {:else}
                  <li class="muted">{t("library.mm.none")}</li>
                {/each}
              </ul>
            </section>
            <section class="pane" data-testid="mm-pane-pedal" aria-label={t("library.mm.tabPedal")}>
              <div class="sechead"><h3>{p.label} <span class="muted small" data-testid="mm-slots">{t("library.mm.slotsUsed", { used: p.used.length, total: p.slots.length })}</span></h3></div>
              {#if p.slots.length}<div class="cap" role="progressbar" aria-label={p.label} aria-valuemin="0" aria-valuemax={p.slots.length} aria-valuenow={p.used.length} data-testid="mm-cap"><div class:full={p.used.length >= p.slots.length} style:width="{Math.round((100 * p.used.length) / p.slots.length)}%"></div></div>{/if}
              {#if (pickers[listPath] ?? []).length > 1}
                <label class="f usein"><span>{t("library.mm.useIn")}</span>
                  <select data-testid="mm-use-target" value={tg?.path} onchange={(e) => (useTarget[listPath] = e.currentTarget.value)}>{#each pickers[listPath] as x (x.path)}<option value={x.path}>{x.label}</option>{/each}</select>
                </label>
              {/if}
              <ul class="slots table" data-testid="mm-pedal-list">
                {#each p.slots as n, k (k)}
                  {#if n ? n.toLowerCase().includes(q) : !q}
                    {@const key = `${listPath}:${k}`}
                    <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
                    <li class:emptyrow={!n} class:dropok={(!n && !!models.dragId && over === key) || (!!models.pedalDrag && models.pedalDrag.list === listPath && over === key)} class:dragging={models.pedalDrag?.list === listPath && models.pedalDrag.slot === k} data-testid={n ? "mm-pedal-row" : "mm-pedal-empty"}
                      draggable={!!n && !editBlock && !models.pedalBusy && !models.rename}
                      ondragstart={(e) => { if (!n) return; models.pedalDrag = { list: listPath, slot: k }; if (e.dataTransfer) { e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", n); } }}
                      ondragend={() => { models.pedalDrag = null; over = ""; }}
                      ondragover={(e) => { if ((!n && models.dragId) || (models.pedalDrag && models.pedalDrag.list === listPath)) { e.preventDefault(); over = key; } }}
                      ondragleave={() => { if (over === key) over = ""; }}
                      ondrop={(e) => { e.preventDefault(); over = ""; if (models.pedalDrag) models.dropPedal(listPath, k); else models.dropOnSlot(listPath, k); }}>
                      {#if n}<span class="grip" aria-hidden="true" title={editBlock ?? t("library.mm.dragToMove")}>⠿</span>{/if}
                      <span class="no" title={t("library.mm.slot")}>{k + 1}</span>
                      {#if n}
                        {#if models.rename && models.rename.list === listPath && models.rename.slot === k}
                          {@const r = models.rename}
                          <input class="nm renamein" type="text" maxlength="32" aria-label={t("library.mm.renameTo")} placeholder={t("library.mm.renameTo")} data-testid="mm-rename-input" bind:value={r.name} onkeydown={(e) => { if (e.key === "Enter") models.renameNow(); else if (e.key === "Escape") { e.stopPropagation(); models.rename = null; } }} />
                          <button type="button" class="pill-btn primary" disabled={models.pedalBusy || !r.name.trim()} data-testid="mm-rename-go" onclick={() => models.renameNow()}>{t("library.mm.rename")}</button>
                          <button type="button" class="pill-btn" data-testid="mm-rename-cancel" onclick={() => { models.rename = null; }}>{t("library.mm.cancel")}</button>
                        {:else}
                        <span class="nm">{n}</span>
                        {#if models.confirmPedalDelete === key}
                          <span class="muted small ask">{t("library.mm.pedalDeleteAsk", { name: n })}</span>
                          <button type="button" class="pill-btn danger" disabled={models.pedalBusy} data-testid="mm-pedal-delete-yes" onclick={() => models.deleteOnPedal(listPath, k)}>{t("library.delete")}</button>
                          <button type="button" class="pill-btn" data-testid="mm-pedal-delete-no" onclick={() => { models.confirmPedalDelete = null; }}>{t("library.keep")}</button>
                        {:else}
                        <span class="rowtools">
                          <button type="button" class="pill-btn ico sm" disabled={!!editBlock || models.pedalBusy} title={editBlock ?? t("library.mm.rename")} aria-label={t("library.mm.rename")} data-testid="mm-pedal-rename" onclick={() => models.startRename(listPath, k, n)}><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16z" /></svg></button>
                          {#if kind !== "ir"}<button type="button" class="pill-btn ico sm" disabled={!store.tree || models.pedalBusy} title={t("library.mm.download")} aria-label={t("library.mm.download")} data-testid="mm-pedal-download" onclick={() => models.copyFromPedal(listPath, k, n)}><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 4v11M7 11l5 5 5-5M5 20h14" /></svg></button>{/if}
                          <button type="button" class="pill-btn ico sm" disabled={!!editBlock || models.pedalBusy} title={editBlock ?? t("library.mm.pedalDelete")} aria-label={t("library.mm.pedalDelete")} data-testid="mm-pedal-delete" onclick={() => { models.rename = null; models.confirmPedalDelete = key; }}><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" /></svg></button>
                        </span>
                        {/if}
                        {/if}
                        {#if tg?.value === n}
                          {@const was = (void store.rev, store.savedModel(tg.path))}
                          {#if was && was !== n}
                            <button type="button" class="inuse changed" data-testid="mm-inuse" disabled={!store.editing} title={t("library.mm.revertTip", { name: was })} onclick={() => store.selectModel(tg.path, was)}>{t("library.mm.revert")}</button>
                          {:else}<span class="inuse same" data-testid="mm-inuse">{t("library.mm.inUse")}</span>{/if}
                        {:else if tg}<button type="button" data-testid="mm-use" disabled={!store.editing} title={hardwareBlock(store.source, "model", tg.path) ?? ""} onclick={() => store.selectModel(tg.path, n)}>{t("library.mm.use")}</button>{/if}
                      {:else}<span class="nm muted">{models.dragId && over === key ? t("library.mm.dropHere") : t("library.mm.emptySlot")}</span>{/if}
                    </li>
                  {/if}
                {:else}<li class="muted">{store.tree ? t("library.mm.emptySlot") : t("library.mm.notConnected")}</li>{/each}
              </ul>
            </section>
          </div>
          <p class="foot" data-testid="mm-libfoot">{t("library.mm.libFoot")}</p>
        {/if}
    </div>
  </div>
{/if}

<style>
  .mm { display: contents; }
  h3 { font-size: 14px; margin: 18px 0 6px; }
  .sechead { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-top: 22px; }
  .sechead h3 { margin: 0; font-size: 16px; }
  .libdir { margin: 6px 0 14px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .tabs, .lists { display: flex; gap: 4px; align-items: center; }
  .tabs { margin-bottom: 10px; }
  @media (max-width: 560px) { .tabs { flex-basis: 100%; } .tabs button { flex: 1; } .lists { flex-wrap: wrap; } .lists input { flex: 1 1 100%; width: auto; margin-left: 0; } .dhead { flex-direction: column; } .dimg { width: 100%; } }
  .tabs button, .lists button { white-space: nowrap; min-height: 36px; padding: 0 12px; border-radius: var(--radius-control); background: transparent; color: var(--muted); }
  .tabs button.on, .lists button.on { background: var(--fill); color: var(--color-text); font-weight: 600; }
  .content { padding: 4px 0 0; }
  .err { margin: 0 0 10px; padding: 10px 12px; border-radius: var(--radius-control); background: color-mix(in srgb, var(--color-danger) 18%, transparent); }
  .muted { color: var(--muted); }
  .small { font-size: 12px; }
  .splash { max-width: 480px; margin: 40px auto; text-align: center; display: flex; flex-direction: column; gap: 12px; align-items: center; line-height: 1.45; }
  .brand { font-size: 22px; font-weight: 700; letter-spacing: 0.08em; }
  .go { height: var(--size-touch); padding: 0 32px; font-size: 15px; }
  .bar { display: flex; align-items: center; gap: 10px; }
  .grow { flex: 1; }
  .who { display: inline-flex; align-items: center; gap: 8px; font-weight: 600; }
  .who img { width: 24px; height: 24px; border-radius: 50%; }
  .browse { display: flex; flex-wrap: wrap; gap: 12px; align-items: end; margin-bottom: 6px; }
  .f { display: flex; flex-direction: column; gap: 2px; font-size: 12px; color: var(--muted); }
  select, input[type="search"] { height: 32px; border-radius: var(--radius-control); border: 0; background: var(--fill); color: var(--color-text); font: inherit; padding: 0 10px; }
  .lists { margin: 12px 0; }
  .lists input { margin-left: auto; width: 200px; }
  .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(140px, 1fr)); gap: 12px; }
  .card { display: flex; flex-direction: column; gap: 4px; align-items: flex-start; text-align: left; padding: 8px; border-radius: 10px; background: var(--fill); }
  .card img, .card .ph { width: 100%; aspect-ratio: 4 / 3; object-fit: cover; border-radius: 6px; background: var(--color-track); }
  .ct { font-weight: 600; }
  .tags { display: flex; gap: 6px; margin: 0; flex-wrap: wrap; }
  .tags span { font-size: 11px; padding: 1px 6px; border-radius: 4px; background: var(--color-track); color: var(--color-text); }
  .more { margin: 14px auto 0; display: block; }
  .detail { display: flex; flex-direction: column; gap: 12px; align-items: flex-start; }
  .dhead { display: flex; gap: 16px; align-items: flex-start; width: 100%; }
  .dimg { width: 180px; aspect-ratio: 4 / 3; object-fit: cover; border-radius: 8px; background: var(--color-track); flex: none; }
  .dinfo { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
  .dinfo h3 { margin: 0; font-size: 20px; }
  .dinfo p { margin: 0; }
  .desc { line-height: 1.4; }
  .link { color: var(--color-accent); text-decoration: underline; padding: 0; }
  .note { margin: 0; padding: 8px 12px; border-radius: 8px; background: var(--fill); }
  .mlist, .files, .slots { list-style: none; margin: 0; padding: 0; width: 100%; }
  .mlist li, .files li { display: flex; flex-wrap: wrap; align-items: center; gap: 12px; min-height: 52px; padding: 10px 0; border-bottom: 1px solid var(--color-separator); }
  .mn, .name { font-weight: 600; }
  .mlist .mn { flex: 1; }
  .saved { color: var(--color-accent); font-weight: 600; }
  .fn { flex: 1; min-width: 0; display: flex; flex-direction: column; }
  .name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .kinds { margin: 12px 0 6px; }
  .split { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 24px; margin-top: 8px; align-items: start; }
  @media (max-width: 760px) { .split { grid-template-columns: minmax(0, 1fr); } }
  .pane { min-width: 0; }
  .pane .sechead { margin-top: 10px; flex-wrap: wrap; row-gap: 8px; }
  .pane .sechead .pill-btn { white-space: nowrap; }
  .titlerow { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: 0 12px; min-width: 0; }
  .titlerow .name { flex: 1 1 55%; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .sel, .selall input { width: 18px; height: 18px; flex: none; accent-color: var(--color-accent); }
  .selallrow { padding: 6px 4px; font-size: 13px; }
  .selall { display: inline-flex; align-items: center; gap: 6px; white-space: nowrap; }
  .folderhead { list-style: none; padding: 2px 0; }
  .folderhead button { display: flex; align-items: center; gap: 6px; width: 100%; background: none; border: 0; color: var(--color-text); font: inherit; font-weight: 600; padding: 8px 2px; cursor: pointer; text-align: left; }
  .grip { color: var(--muted, #888); cursor: grab; user-select: none; width: 14px; text-align: center; }
  li.dragging { opacity: 0.45; }
  .infopanel { display: flex; flex-wrap: wrap; gap: 8px 12px; margin-top: 6px; padding: 8px 10px; border-radius: 8px; background: var(--fill); }
  .infopanel .f { flex: 1 1 200px; min-width: 160px; }
  .infopanel .tagin { flex: none; width: 100%; height: 28px; min-width: 0; box-sizing: border-box; }
  .facts { display: grid; grid-template-columns: auto 1fr; gap: 2px 10px; margin: 0; flex-basis: 100%; font-size: 0.85em; }
  .facts dt { color: var(--muted, #888); } .facts dd { margin: 0; overflow-wrap: anywhere; }
  .notetext { align-self: center; }
  .rowtools { display: inline-flex; gap: 4px; margin-left: auto; }
  .pill-btn.sm { min-width: 30px; height: 30px; padding: 0 6px; }
  .renamein { flex: 1; min-width: 0; }
  .ask { margin-left: auto; }
  .pill-btn.ico { min-width: 40px; padding: 0 10px; display: inline-flex; align-items: center; justify-content: center; }
  .files li.dragging { opacity: 0.45; }
  .files li[draggable="true"] { cursor: grab; }
  .slots.table li.dropok { outline: 2px dashed var(--color-accent); outline-offset: -2px; border-radius: var(--radius-control); }
  .cap { height: 6px; border-radius: 3px; background: var(--color-track); overflow: hidden; margin: 2px 0 8px; }
  .cap div { height: 100%; background: var(--color-accent); }
  .cap div.full { background: var(--color-danger); }
  .slots { columns: 2 220px; font-size: 13px; }
  .slots li { padding: 2px 0; break-inside: avoid; }
  .slots.table { columns: 1; }
  .slots.table li { display: flex; align-items: center; gap: 10px; padding: 3px 0; border-bottom: 1px solid var(--color-separator); min-height: 34px; }
  .slots.table .no { width: 28px; text-align: right; color: var(--muted); font-variant-numeric: tabular-nums; }
  .slots.table .nm { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .slots.table button, .slots.table .inuse { min-width: 64px; display: inline-flex; align-items: center; justify-content: center; box-sizing: border-box; }
  .slots.table .inuse { min-height: 30px; padding: 0 12px; border-radius: var(--radius-control); font-size: 13px; font-weight: 600; border: 0; }
  .slots.table .inuse.same { color: var(--color-success); background: color-mix(in srgb, var(--color-success) 16%, transparent); }
  .slots.table .inuse.changed { color: var(--color-warning); background: color-mix(in srgb, var(--color-warning) 18%, transparent); }
  .slots.table button:not(.inuse) { min-height: 30px; padding: 0 12px; border-radius: var(--radius-control); background: var(--fill); color: var(--color-text); }
  .slots.table button:disabled { opacity: 0.45; }
  .usein { margin: 4px 0 6px; }
  .danger { background: var(--color-danger); color: var(--color-white); }
  .sendform { flex-basis: 100%; display: flex; flex-wrap: wrap; gap: 10px; align-items: end; padding: 8px 0 12px; }
  .sendform input { height: 32px; border-radius: var(--radius-control); border: 0; background: var(--fill); color: var(--color-text); font: inherit; padding: 0 10px; width: 100%; }
  .sendform .f.grow { flex: 1 1 200px; }
  .libfilter { width: 100%; margin-bottom: 4px; }
  .bar .libfilter { margin: 0; flex: 1 1 auto; width: auto; min-width: 0; height: 36px; }
  .onpedal { font-size: 12px; color: var(--color-success); }
  .tagrow { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; margin-top: 4px; }
  .tag { font-size: 11px; padding: 2px 8px; border-radius: 99px; background: var(--color-track); }
  .tagin { height: 28px; flex: 1 1 160px; min-width: 120px; border-radius: var(--radius-control); border: 0; background: var(--fill); color: var(--color-text); font: inherit; font-size: 12px; padding: 0 8px; }
  .dup .chk { display: flex; align-items: center; gap: 6px; color: var(--color-text); }
  .foot { margin-top: 22px; color: var(--muted); font-size: 12px; }
</style>
