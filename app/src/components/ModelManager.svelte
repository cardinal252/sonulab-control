<script lang="ts">
  import { store } from "../lib/store.svelte";
  import { models } from "../lib/models.svelte";
  import { creatorName, fmtBytes, formatLabel, gearLabel, licenseLabel, openLibraryFolder, openUrl, usable, type LibraryItem, type T3kTone } from "../lib/tone3000";
  import type { ListTab } from "../lib/tone3000";
  import { hardwareBlock } from "../lib/policy";
  import { t } from "../lib/i18n.svelte";

  const TABS = $derived([["tone3000", t("library.mm.tabTone")], ["library", t("library.mm.tabLibrary")], ["pedal", t("library.mm.tabPedal")]] as const);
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
  /** What the pedal has room for, per group of files in the Library tab: amps and drives for models, the IR slots for IRs. */
  const room = $derived.by(() => {
    if (!store.tree) return { models: "", irs: "" };
    // The label is only needed when a line covers two lists; under the "IRs" heading it would say IRs twice.
    const line = (ps: typeof pedal) => ps.map((p) => `${ps.length > 1 ? `${p.label}: ` : ""}${t("library.mm.slotsUsed", { used: p.used.length, total: p.slots.length })}`).join(" · ");
    return { models: line(pedal.slice(0, 2)), irs: line(pedal.slice(2)) };
  });
  const groups = $derived([
    ["models", t("library.mm.models"), models.items.filter((i) => i.kind === "models")],
    ["irs", t("library.mm.irs"), models.items.filter((i) => i.kind === "irs")],
  ] as [string, string, LibraryItem[]][]);
  /** Why sending an IR to the pedal is not possible right now, or null. */
  const sendBlock = $derived.by(() => {
    void store.rev;
    return hardwareBlock(store.source, "irUpload") ?? (store.editing ? null : t("library.needEditing"));
  });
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
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
  <div class="scrim" data-testid="models-scrim" onclick={(e) => { if (e.target === e.currentTarget) models.close(); }}>
    <div class="sheet" role="dialog" aria-modal="true" aria-labelledby="mm-title" data-testid="models-sheet">
      <header>
        <h2 id="mm-title">{t("library.mm.title")}</h2>
        <div class="tabs" role="tablist">
          {#each TABS as [k, l] (k)}
            <button type="button" role="tab" aria-selected={models.tab === k} class:on={models.tab === k} data-testid="mm-tab-{k}" onclick={() => models.setTab(k)}>{l}</button>
          {/each}
        </div>
        <button type="button" class="x" aria-label={t("library.close")} data-testid="mm-close" onclick={() => models.close()}>×</button>
      </header>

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

        {:else if models.tab === "library"}
          <div class="bar">
            <span class="muted small" data-testid="mm-libdir">{models.status?.libraryDir ?? ""}</span>
            <span class="grow"></span>
            <button type="button" class="pill-btn" data-testid="mm-openfolder" onclick={() => openLibraryFolder().catch(fail)}>{t("library.mm.openFolder")}</button>
          </div>
          <input type="search" class="libfilter" placeholder={t("library.mm.filterPlaceholder")} aria-label={t("library.mm.filterLabel")} data-testid="mm-filter" bind:value={models.filter} />
          {#each groups as [id, title, all] (id)}
            {@const rows = all.filter((i) => models.matches(i))}
            <h3>{title} <span class="muted small">{rows.length === all.length ? rows.length : t("library.ofTotal", { n: rows.length, total: all.length })}</span></h3>
            {#if room[id as "models" | "irs"]}<p class="muted small room" data-testid="mm-room-{id}">{t("library.mm.onThePedal")} {room[id as "models" | "irs"]}</p>{/if}
            <ul class="files" data-testid="mm-files-{id}">
              {#each rows as i (i.id)}
                {@const n = models.noteOf(i.id)}
                {@const onPedal = models.onPedalAs(i.id)}
                <li data-testid="mm-file">
                  <div class="fn">
                    <span class="name">{i.meta ? (i.meta.model_name && i.meta.model_name !== i.meta.title ? `${i.meta.title} – ${i.meta.model_name}` : i.meta.title) : i.file}</span>
                    <span class="muted small" data-testid="mm-file-info">{fileInfo(i)}</span>
                    {#if onPedal}<span class="onpedal" data-testid="mm-onpedal">{t("library.mm.onPedalAs", { name: onPedal })}</span>{/if}
                    <span class="tagrow">
                      {#each n.tags as tag (tag)}<button type="button" class="tag" aria-label={t("library.mm.filterBy", { tag })} onclick={() => { models.filter = tag; }}>{tag}</button>{/each}
                      <input class="tagin" aria-label={t("library.mm.tagsFor", { file: i.file })} placeholder={t("library.mm.tagsPlaceholder")} data-testid="mm-tags" value={n.tags.join(", ")} onchange={(e) => models.setTags(i.id, e.currentTarget.value)} />
                      <input class="tagin note" aria-label={t("library.noteFor", { name: i.file })} placeholder={t("library.note")} data-testid="mm-note" value={n.note} maxlength="300" onchange={(e) => models.setNote(i.id, e.currentTarget.value)} />
                    </span>
                  </div>
                  {#if i.kind === "irs" && store.tree}
                    <button type="button" class="pill-btn" disabled={!!sendBlock} title={sendBlock ?? undefined} data-testid="mm-send" onclick={() => models.startSend(i)}>{t("library.mm.sendToPedal")}</button>
                  {/if}
                  {#if models.confirmDelete === i.id}
                    <button type="button" class="pill-btn danger" data-testid="mm-delete-yes" onclick={() => models.remove(i.id)}>{t("library.delete")}</button>
                    <button type="button" class="pill-btn" data-testid="mm-delete-no" onclick={() => { models.confirmDelete = null; }}>{t("library.keep")}</button>
                  {:else}
                    <button type="button" class="pill-btn" data-testid="mm-delete" aria-label={t("library.deleteName", { name: i.file })} onclick={() => { models.confirmDelete = i.id; }}>{t("library.delete")}</button>
                  {/if}
                  {#if models.send && models.send.id === i.id}
                    {@const d = models.send}
                    {@const slots = models.emptyIrSlots()}
                    <div class="sendform" data-testid="mm-sendform">
                      {#if !slots.length}
                        <p class="muted">{t("library.mm.noSlots")}</p>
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
              {:else}
                <li class="muted">{t("library.mm.none")}</li>
              {/each}
            </ul>
          {/each}
          <p class="foot" data-testid="mm-libfoot">{t("library.mm.libFoot")}</p>

        {:else}
          <p class="muted" data-testid="mm-pedal-note">{t("library.mm.pedalNote")}</p>
          {#each pedal as p (p.label)}
            <h3>{p.label} <span class="muted small" data-testid="mm-slots">{t("library.mm.slotsUsed", { used: p.used.length, total: p.slots.length })}</span></h3>
            {#if p.slots.length}<div class="cap" role="progressbar" aria-label={p.label} aria-valuemin="0" aria-valuemax={p.slots.length} aria-valuenow={p.used.length} data-testid="mm-cap"><div class:full={p.used.length >= p.slots.length} style:width="{Math.round((100 * p.used.length) / p.slots.length)}%"></div></div>{/if}
            <ul class="slots">
              {#each p.used as n, k (k + n)}<li>{n}</li>{:else}<li class="muted">{store.tree ? t("library.mm.emptySlot") : t("library.mm.notConnected")}</li>{/each}
            </ul>
          {/each}
        {/if}
      </div>
    </div>
  </div>
{/if}

<style>
  .scrim { position: fixed; inset: 0; z-index: 30; background: rgba(0, 0, 0, 0.55); display: grid; place-items: center; }
  .sheet { width: min(860px, 96vw); height: min(720px, 94vh); display: flex; flex-direction: column; border-radius: 14px; background: var(--color-surface); border: 1px solid var(--color-track); box-shadow: 0 20px 60px rgba(0, 0, 0, 0.65); overflow: hidden; }
  header { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 16px; padding: 12px 16px; border-bottom: 1px solid var(--color-separator); }
  h2 { font-size: 17px; margin: 0; white-space: nowrap; }
  h3 { font-size: 14px; margin: 18px 0 6px; }
  .tabs, .lists { display: flex; gap: 4px; align-items: center; }
  .tabs { flex: 1 1 auto; }
  .x { margin-left: auto; }
  @media (max-width: 560px) { .x { order: 2; } .tabs { order: 3; flex-basis: 100%; } .tabs button { flex: 1; } .lists { flex-wrap: wrap; } .lists input { flex: 1 1 100%; width: auto; margin-left: 0; } .dhead { flex-direction: column; } .dimg { width: 100%; } }
  .tabs button, .lists button { white-space: nowrap; min-height: 36px; padding: 0 12px; border-radius: var(--radius-control); background: transparent; color: var(--muted); }
  .tabs button.on, .lists button.on { background: var(--fill); color: var(--color-text); font-weight: 600; }
  .x { width: var(--size-touch); height: var(--size-touch); font-size: 22px; border-radius: 10px; }
  .content { flex: 1; overflow-y: auto; padding: 14px 16px 18px; }
  .err { margin: 0; padding: 10px 16px; background: color-mix(in srgb, var(--color-danger) 18%, transparent); color: var(--color-text); }
  .muted { color: var(--muted); }
  .small { font-size: 12px; }
  .splash { max-width: 480px; margin: 40px auto; text-align: center; display: flex; flex-direction: column; gap: 12px; align-items: center; line-height: 1.45; }
  .brand { font-size: 22px; font-weight: 700; letter-spacing: 0.08em; }
  .go { height: var(--size-touch); padding: 0 32px; font-size: 15px; }
  .bar { display: flex; align-items: center; gap: 10px; margin-bottom: 10px; }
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
  .mlist li, .files li { display: flex; flex-wrap: wrap; align-items: center; gap: 12px; min-height: 52px; border-bottom: 1px solid var(--color-separator); }
  .mn, .name { font-weight: 600; }
  .mlist .mn { flex: 1; }
  .saved { color: var(--color-accent); font-weight: 600; }
  .fn { flex: 1; min-width: 0; display: flex; flex-direction: column; }
  .name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .room { margin: -4px 0 6px; }
  .cap { height: 6px; border-radius: 3px; background: var(--color-track); overflow: hidden; margin: 2px 0 8px; }
  .cap div { height: 100%; background: var(--color-accent); }
  .cap div.full { background: var(--color-danger); }
  .slots { columns: 2 220px; font-size: 13px; }
  .slots li { padding: 2px 0; break-inside: avoid; }
  .danger { background: var(--color-danger); color: var(--color-white); }
  .sendform { flex-basis: 100%; display: flex; flex-wrap: wrap; gap: 10px; align-items: end; padding: 8px 0 12px; }
  .sendform input { height: 32px; border-radius: var(--radius-control); border: 0; background: var(--fill); color: var(--color-text); font: inherit; padding: 0 10px; width: 100%; }
  .sendform .f.grow { flex: 1 1 200px; }
  .libfilter { width: 100%; margin-bottom: 4px; }
  .onpedal { font-size: 12px; color: var(--color-success); }
  .tagrow { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; margin-top: 4px; }
  .tag { font-size: 11px; padding: 2px 8px; border-radius: 99px; background: var(--color-track); }
  .tagin { height: 28px; flex: 1 1 160px; min-width: 120px; border-radius: var(--radius-control); border: 0; background: var(--fill); color: var(--color-text); font: inherit; font-size: 12px; padding: 0 8px; }
  .tagin.note { flex: 2 1 200px; }
  .dup .chk { display: flex; align-items: center; gap: 6px; color: var(--color-text); }
  .foot { margin-top: 22px; color: var(--muted); font-size: 12px; }
</style>
