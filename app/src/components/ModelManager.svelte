<script lang="ts">
  import { store } from "../lib/store.svelte";
  import { models } from "../lib/models.svelte";
  import { creatorName, fmtBytes, formatLabel, gearLabel, licenseLabel, openLibraryFolder, openUrl, usable, type LibraryItem, type T3kTone } from "../lib/tone3000";
  import type { ListTab } from "../lib/tone3000";
  import { hardwareBlock } from "../lib/policy";

  const TABS = [["tone3000", "TONE3000"], ["library", "My library"], ["pedal", "On the pedal"]] as const;
  const LISTS: [ListTab, string][] = [["favorites", "Favorites"], ["created", "Created"], ["downloaded", "Downloaded"]];
  const PEDAL_LISTS = [["root\\nam_amp", "Amp models"], ["root\\nam_drive", "Drive models"], ["root\\ir_list", "IRs"]] as const;

  const pedal = $derived.by(() => {
    void store.rev;
    return PEDAL_LISTS.map(([path, label]) => {
      const v = store.tree?.get(path)?.value;
      const slots = Array.isArray(v) ? (v as unknown[]).map((x) => String(x ?? "")) : [];
      return { label, slots, used: slots.filter(Boolean) };
    });
  });
  const groups = $derived([
    ["Models", models.items.filter((i) => i.kind === "models")],
    ["IRs", models.items.filter((i) => i.kind === "irs")],
  ] as [string, LibraryItem[]][]);
  /** Why sending an IR to the pedal is not possible right now, or null. */
  const sendBlock = $derived.by(() => {
    void store.rev;
    return hardwareBlock(store.source, "irUpload") ?? (store.editing ? null : "Turn editing on (unlock) first.");
  });
  const user = $derived(models.status?.user);
  const handle = $derived(user ? user.display_name || user.username || "" : "");
  /** "2.3 MB · by Creator · CC BY · standard · A1", or "… · added by you" for a file the user put there. */
  const fileInfo = (i: LibraryItem) => {
    const m = i.meta;
    return (m
      ? [fmtBytes(i.bytes), m.creator ? `by ${m.creator}` : "", licenseLabel(m.license), m.size ?? "", m.architecture ? `A${m.architecture}` : ""]
      : [fmtBytes(i.bytes), "added by you"]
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
        <h2 id="mm-title">Models and IRs</h2>
        <div class="tabs" role="tablist">
          {#each TABS as [k, l] (k)}
            <button type="button" role="tab" aria-selected={models.tab === k} class:on={models.tab === k} data-testid="mm-tab-{k}" onclick={() => models.setTab(k)}>{l}</button>
          {/each}
        </div>
        <button type="button" class="x" aria-label="Close" data-testid="mm-close" onclick={() => models.close()}>×</button>
      </header>

      {#if models.error}<p class="err" role="alert" data-testid="mm-error">{models.error}</p>{/if}

      <div class="content">
        {#if models.tab === "tone3000"}
          {#if !models.status}
            <p class="muted">Loading…</p>
          {:else if !models.status.configured}
            <div class="splash" data-testid="mm-unconfigured">
              <div class="brand">TONE3000</div>
              <p>This build of StompStation Control has no TONE3000 key, so browsing is switched off. Your library still works, and you can drop <code>.nam</code> and <code>.wav</code> files into its folder.</p>
              <p class="muted">Builds that include a key (set <code>TONE3000_CLIENT_ID</code>) show the catalog here.</p>
            </div>
          {:else if !models.status.signedIn}
            <div class="splash" data-testid="mm-splash">
              <div class="brand">TONE3000</div>
              <p>StompStation Control has partnered with TONE3000 to give you access to a massive library of Neural Amp Modeler (NAM) captures and IRs of real analog gear, created by a global community of musicians.</p>
              {#if models.waiting}
                <p class="muted" data-testid="mm-waiting">Waiting for you to finish signing in in your browser…</p>
                <button type="button" class="pill-btn" data-testid="mm-cancel" onclick={() => models.cancelSignIn()}>Cancel</button>
              {:else}
                <button type="button" class="pill-btn primary go" data-testid="mm-continue" onclick={() => models.continueSignIn()}>Continue</button>
                <p class="muted small">Opens tone3000.com in your browser to sign in with your email.</p>
              {/if}
            </div>
          {:else if models.detail}
            {@const d = models.detail}
            <div class="detail" data-testid="mm-detail">
              <button type="button" class="pill-btn" data-testid="mm-back" onclick={() => models.back()}>← Back</button>
              <div class="dhead">
                {#if cardImg(d.tone)}<img class="dimg" src={cardImg(d.tone)} alt="" />{:else}<div class="dimg ph" aria-hidden="true"></div>{/if}
                <div class="dinfo">
                  <h3 data-testid="mm-title">{d.tone.title}</h3>
                  <p class="tags"><span>{gearLabel(d.tone.gear, d.tone.format)}</span><span>{formatLabel(d.tone.format)}</span>{#if licenseLabel(d.tone.license)}<span data-testid="mm-license">{licenseLabel(d.tone.license)}</span>{/if}</p>
                  <p class="muted">by <button type="button" class="link" data-testid="mm-creator" onclick={() => openUrl(d.tone.user.url).catch(fail)}>@{creatorName(d.tone.user)}</button> · <button type="button" class="link" onclick={() => openUrl(d.tone.url).catch(fail)}>View on TONE3000</button></p>
                  {#if d.tone.description}<p class="desc">{d.tone.description}</p>{/if}
                </div>
              </div>
              {#if !usable(d.tone.format)}
                <p class="note">The pedal only uses NAM models and IRs, so this {formatLabel(d.tone.format)} tone cannot be saved.</p>
              {/if}
              <ul class="mlist" data-testid="mm-models">
                {#each d.models as m (m.id)}
                  <li>
                    <span class="mn">{m.name}</span>
                    <span class="muted small">{m.size}{m.architecture ? ` · A${m.architecture}` : ""}</span>
                    {#if models.inLibrary(m) || models.dl[m.id] === "done"}
                      <span class="saved" data-testid="mm-saved">Saved</span>
                    {:else}
                      <button type="button" class="pill-btn primary" disabled={!usable(d.tone.format) || models.dl[m.id] === "busy"} data-testid="mm-download" onclick={() => models.download(m)}>{models.dl[m.id] === "busy" ? "Downloading…" : "Download"}</button>
                    {/if}
                  </li>
                {:else}
                  <li class="muted">This tone has no models you can download.</li>
                {/each}
              </ul>
            </div>
          {:else}
            <div class="bar">
              <span class="who" data-testid="mm-user">{#if user?.avatar_url}<img src={user.avatar_url} alt="" />{/if}@{handle}</span>
              <span class="grow"></span>
              <button type="button" class="pill-btn" data-testid="mm-signout" onclick={() => models.signOut()}>Sign out</button>
            </div>
            <div class="browse">
              <button type="button" class="pill-btn primary" disabled={models.waiting} data-testid="mm-browse" onclick={() => models.browse()}>{models.waiting ? "Waiting for your browser…" : "Browse TONE3000"}</button>
              <label class="f"><span>Show</span>
                <select bind:value={models.format} data-testid="mm-format" aria-label="Format">
                  <option value="">NAM and IRs</option><option value="nam">NAM models</option><option value="ir">IRs</option>
                </select></label>
              <label class="f"><span>NAM architecture</span>
                <select bind:value={models.architecture} data-testid="mm-arch" aria-label="NAM architecture">
                  <option value="1">A1</option><option value="2">A2</option><option value="custom">Custom</option>
                </select></label>
              {#if models.waiting}<button type="button" class="pill-btn" data-testid="mm-cancel" onclick={() => models.cancelSignIn()}>Cancel</button>{/if}
            </div>
            <p class="muted small">Which NAM architecture the pedal runs has not been confirmed; A1 is the usual one. Try a model before relying on it.</p>
            <div class="lists" role="tablist">
              {#each LISTS as [k, l] (k)}
                <button type="button" role="tab" aria-selected={models.list === k} class:on={models.list === k} data-testid="mm-list-{k}" onclick={() => models.setList(k)}>{l}</button>
              {/each}
              <input type="search" placeholder="Search your tones" aria-label="Search your tones" data-testid="mm-search" value={models.query} onchange={(e) => models.search(e.currentTarget.value)} />
            </div>
            <div class="grid" data-testid="mm-grid">
              {#each models.tones as t (t.id)}
                <button type="button" class="card" data-testid="mm-tone" onclick={() => models.openTone(t.id)}>
                  {#if cardImg(t)}<img src={cardImg(t)} alt="" loading="lazy" />{:else}<div class="ph" aria-hidden="true"></div>{/if}
                  <span class="ct">{t.title}</span>
                  <span class="tags"><span>{gearLabel(t.gear, t.format)}</span><span>{formatLabel(t.format)}</span></span>
                  <span class="muted small">@{creatorName(t.user)}</span>
                </button>
              {:else}
                {#if !models.loading}<p class="muted">Nothing here yet. Use Browse TONE3000 to find tones.</p>{/if}
              {/each}
            </div>
            {#if models.page < models.totalPages}
              <button type="button" class="pill-btn more" disabled={models.loading} data-testid="mm-more" onclick={() => models.load(false)}>{models.loading ? "Loading…" : "Show more"}</button>
            {/if}
          {/if}
          {#if models.status?.configured}<p class="foot">Powered by <b>TONE3000</b>. Models and IRs belong to their creators; check each licence before using them.</p>{/if}

        {:else if models.tab === "library"}
          <div class="bar">
            <span class="muted small" data-testid="mm-libdir">{models.status?.libraryDir ?? ""}</span>
            <span class="grow"></span>
            <button type="button" class="pill-btn" data-testid="mm-openfolder" onclick={() => openLibraryFolder().catch(fail)}>Open folder</button>
          </div>
          <input type="search" class="libfilter" placeholder="Filter by name, tag or note" aria-label="Filter library" data-testid="mm-filter" bind:value={models.filter} />
          {#each groups as [title, all] (title)}
            {@const rows = all.filter((i) => models.matches(i))}
            <h3>{title} <span class="muted small">{rows.length === all.length ? rows.length : `${rows.length} of ${all.length}`}</span></h3>
            <ul class="files" data-testid="mm-files-{title.toLowerCase()}">
              {#each rows as i (i.id)}
                {@const n = models.noteOf(i.id)}
                {@const onPedal = models.onPedalAs(i.id)}
                <li data-testid="mm-file">
                  <div class="fn">
                    <span class="name">{i.meta ? (i.meta.model_name && i.meta.model_name !== i.meta.title ? `${i.meta.title} – ${i.meta.model_name}` : i.meta.title) : i.file}</span>
                    <span class="muted small" data-testid="mm-file-info">{fileInfo(i)}</span>
                    {#if onPedal}<span class="onpedal" data-testid="mm-onpedal">On the pedal as “{onPedal}”</span>{/if}
                    <span class="tagrow">
                      {#each n.tags as t (t)}<button type="button" class="tag" aria-label="Filter by {t}" onclick={() => { models.filter = t; }}>{t}</button>{/each}
                      <input class="tagin" aria-label="Tags for {i.file} (comma separated)" placeholder="Add tags: clean, crunch, 4x12" data-testid="mm-tags" value={n.tags.join(", ")} onchange={(e) => models.setTags(i.id, e.currentTarget.value)} />
                      <input class="tagin note" aria-label="Note for {i.file}" placeholder="Note" data-testid="mm-note" value={n.note} maxlength="300" onchange={(e) => models.setNote(i.id, e.currentTarget.value)} />
                    </span>
                  </div>
                  {#if i.kind === "irs" && store.tree}
                    <button type="button" class="pill-btn" disabled={!!sendBlock} title={sendBlock ?? undefined} data-testid="mm-send" onclick={() => models.startSend(i)}>Send to pedal…</button>
                  {/if}
                  {#if models.confirmDelete === i.id}
                    <button type="button" class="pill-btn danger" data-testid="mm-delete-yes" onclick={() => models.remove(i.id)}>Delete</button>
                    <button type="button" class="pill-btn" data-testid="mm-delete-no" onclick={() => { models.confirmDelete = null; }}>Keep</button>
                  {:else}
                    <button type="button" class="pill-btn" data-testid="mm-delete" aria-label="Delete {i.file}" onclick={() => { models.confirmDelete = i.id; }}>Delete</button>
                  {/if}
                  {#if models.send && models.send.id === i.id}
                    {@const d = models.send}
                    {@const slots = models.emptyIrSlots()}
                    <div class="sendform" data-testid="mm-sendform">
                      {#if !slots.length}
                        <p class="muted">The pedal has no empty IR slots. Delete one on the pedal first.</p>
                      {:else}
                        <label class="f"><span>Slot</span><select bind:value={d.slot} data-testid="mm-send-slot" aria-label="IR slot">{#each slots as n (n)}<option value={n}>{n + 1}</option>{/each}</select></label>
                        <label class="f grow"><span>Name on the pedal</span><input type="text" maxlength="32" bind:value={d.name} data-testid="mm-send-name" aria-label="Name on the pedal" /></label>
                        {#if d.dup}<label class="f dup" data-testid="mm-dup"><span>Already on the pedal as “{d.dup}”</span><span class="chk"><input type="checkbox" bind:checked={d.force} data-testid="mm-send-again" /> Send again</span></label>{/if}
                        <button type="button" class="pill-btn primary" disabled={d.busy || !d.name.trim() || d.slot < 0 || (!!d.dup && !d.force)} data-testid="mm-send-go" onclick={() => models.sendNow()}>{d.busy ? `Sending… ${Math.round(d.progress * 100)}%` : "Send"}</button>
                      {/if}
                      <button type="button" class="pill-btn" data-testid="mm-send-cancel" onclick={() => { models.send = null; }}>Cancel</button>
                    </div>
                  {/if}
                </li>
              {:else}
                <li class="muted">None yet.</li>
              {/each}
            </ul>
          {/each}
          <p class="foot" data-testid="mm-libfoot">These files are on this computer. An IR can be sent to an empty IR slot on the pedal (tried over USB only); sending models is not built yet. Only 48 kHz mono IRs are supported; the first 2048 samples are used, level-matched, as VoidX does.</p>

        {:else}
          <p class="muted" data-testid="mm-pedal-note">What the pedal holds now (read only). Sending an IR works; models, renaming and deleting are not built yet.</p>
          {#each pedal as p (p.label)}
            <h3>{p.label} <span class="muted small" data-testid="mm-slots">{p.used.length} of {p.slots.length} slots used</span></h3>
            <ul class="slots">
              {#each p.used as n, k (k + n)}<li>{n}</li>{:else}<li class="muted">{store.tree ? "Empty" : "Not connected"}</li>{/each}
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
  code { background: var(--fill); padding: 0 4px; border-radius: 4px; }
</style>
