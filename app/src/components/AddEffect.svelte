<script lang="ts">
  import { onMount } from "svelte";
  import { store } from "../lib/store.svelte";
  import { parseChain } from "../lib/chain";
  import { viewport } from "../lib/viewport.svelte";
  import type { TemplateEntry } from "../lib/blockTemplate";
  import { GENERIC_ICON, PICKER, PICKER_GROUPS, availability, blockIcon, groupLabel, type PickerEntry } from "../lib/blocks";
  import { t as tr } from "../lib/i18n.svelte";
  let { slot, wire, replace = false, onclose }: { slot: number; wire?: number; replace?: boolean; onclose: () => void } = $props();

  const avail = $derived.by(() => {
    void store.rev;
    const tree = store.tree;
    const placed = ((tree && parseChain(tree)?.slots) || []).map((p, i) => (replace && i === slot ? "" : p));
    return new Map(PICKER.map((e) => [e.label, { e, av: tree ? availability(tree, placed, e) : null }]));
  });

  let query = $state("");
  let chip = $state("All");
  const sections = $derived.by(() => {
    const q = query.trim().toLowerCase();
    return PICKER_GROUPS.filter((g) => chip === "All" || g.id === chip)
      .map((g) => ({ ...g, items: g.labels.filter((l) => !q || l.toLowerCase().includes(q)).map((l) => avail.get(l)!).filter(Boolean) }))
      .filter((g) => g.items.length);
  });
  const cols = $derived(viewport.narrow ? 2 : 4);

  /** Saved effect templates: picking one places a free block of its kind and recalls the template onto it. */
  const tplBlocked = $derived.by(() => { void store.rev; return store.templateBlocked(); });
  const tpls = $derived.by(() => {
    void store.rev;
    const tree = store.tree;
    if (replace || !tree || !store.devMode) return [];
    const placed = parseChain(tree)?.slots ?? [];
    const q = query.trim().toLowerCase();
    return store.templates
      .filter((t) => (chip === "All" || chip === "Templates") && (!q || t.template.name.toLowerCase().includes(q) || t.template.label.toLowerCase().includes(q)))
      .map((t) => {
        const pe = PICKER.find((p) => p.desc === t.template.kind);
        const av = pe ? availability(tree, placed, pe) : null;
        return { t, av, why: !pe ? tr("editor.add.cannotPlace") : tplBlocked ?? (av && !av.enabled ? tr("editor.add.allInUse") : "") };
      });
  });
  async function pickTemplate(t: TemplateEntry, why: string) {
    if (why) return;
    const target = slot, at = wire;
    onclose();
    await store.placeTemplate(t, target, at);
  }

  let dlg: HTMLDivElement;
  let search: HTMLInputElement;
  onMount(() => search.focus());

  const title = $derived(replace ? tr("editor.add.replaceSlot", { n: slot + 1 }) : wire === undefined ? tr("editor.add.toSlot", { n: slot + 1 }) : wire === 0 ? tr("editor.add.atStart") : wire >= 14 ? tr("editor.add.atEnd") : tr("editor.add.after", { n: wire }));
  const blockCategoryOfKind = (kind: string) => PICKER_GROUPS.find((g) => g.labels.some((l) => PICKER.find((p) => p.label === l)?.desc === kind))?.cat ?? "misc";
  const tiles = () => [...dlg.querySelectorAll<HTMLButtonElement>("[data-testid=picker-item],[data-testid=picker-template]")];
  const line = (n: number, total: number) => (n < 1 ? tr("editor.add.allInUse") : tr("editor.add.available", { n, total }));

  async function pick(e: PickerEntry, enabled: boolean) {
    if (!enabled) return; // greyed: focusable (it says why) but does nothing
    const target = slot; // the dialog (and its props) go away on close
    const at = wire;
    const swap = replace;
    onclose();
    await store.addBlock(target, e, at, swap);
  }

  function keydown(e: KeyboardEvent) {
    if (e.key === "Escape") { onclose(); return; }
    const t = tiles();
    const i = t.indexOf(document.activeElement as HTMLButtonElement);
    const move = (k: number) => { e.preventDefault(); t[Math.max(0, Math.min(t.length - 1, k))]?.focus(); };
    if (i < 0) {
      // in the search field (or a chip): Down goes to the first tile
      if (e.key === "ArrowDown" && document.activeElement === search) move(0);
      return;
    }
    if (e.key === "ArrowRight") move(i + 1);
    else if (e.key === "ArrowLeft") move(i - 1);
    else if (e.key === "ArrowDown") move(i + cols);
    else if (e.key === "ArrowUp") { if (i < cols) { e.preventDefault(); search.focus(); } else move(i - cols); }
    else if (e.key.length === 1 && !e.metaKey && !e.ctrlKey && !e.altKey && e.key !== " ") search.focus(); // type to search
  }
</script>

<svelte:window onkeydown={keydown} />
<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="backdrop" onclick={onclose}></div>
<div class="dlg" class:narrow={viewport.narrow} role="dialog" aria-label={replace ? tr("editor.add.dialogReplace") : tr("editor.add.dialogAdd")} bind:this={dlg}>
  <div class="h"><h2>{title}</h2>
    <button type="button" class="x" aria-label={tr("editor.add.close")} data-testid="picker-close" onclick={onclose}>
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M5 5l14 14M19 5L5 19" /></svg>
    </button>
  </div>
  <div class="main">
  <div class="chips" role="group" aria-label={tr("editor.add.filter")}>
    {#each ["All", ...(replace || !store.devMode || !store.templates.length ? [] : ["Templates"]), ...PICKER_GROUPS.map((g) => g.id)] as c (c)}
      <button type="button" class="chip" class:on={chip === c} aria-pressed={chip === c} data-testid="picker-chip" onclick={() => (chip = c)}>{c === "All" ? tr("editor.add.all") : c === "Templates" ? tr("editor.add.templates") : groupLabel(c)}</button>
    {/each}
  </div>
  <div class="right">
  <input class="search" type="search" placeholder={tr("editor.add.search")} aria-label={tr("editor.add.search")} data-testid="picker-search" bind:value={query} bind:this={search} />
  <div class="body">
    {#if tpls.length}
      <section class="group" aria-label={tr("editor.add.templates")} data-testid="picker-templates" style="--cat: var(--color-accent)">
        <h3><i class="dot"></i>{tr("editor.add.templates")}</h3>
        <div class="grid" style="grid-template-columns: repeat({cols}, 1fr)">
          {#each tpls as { t, why } (t.id)}
            <button type="button" class="opt" class:used={!!why} aria-disabled={!!why} aria-label={tr("editor.add.templateAria", { name: t.template.name, detail: why || t.template.label })} title={why || undefined} onclick={() => pickTemplate(t, why)} data-testid="picker-template" style="--cat: var(--cat-{blockCategoryOfKind(t.template.kind)})">
              <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d={blockIcon(t.template.label) ?? GENERIC_ICON} /></svg>
              <span class="n">{t.template.name}</span>
              <span class="tag">{why || t.template.label}</span>
            </button>
          {/each}
        </div>
      </section>
    {/if}
    {#each sections as g (g.id)}
      <section class="group" aria-label={groupLabel(g.id)} data-testid="picker-group" style="--cat: var(--cat-{g.cat})">
        <h3><i class="dot"></i>{groupLabel(g.id)}</h3>
        <div class="grid" style="grid-template-columns: repeat({cols}, 1fr)">
          {#each g.items as { e, av } (e.label)}
            {@const ok = !!av?.enabled}
            <button type="button" class="opt" class:used={!ok} aria-disabled={!ok} aria-label={`${e.label}, ${line(av?.n ?? 0, av?.m ?? 0)}`} onclick={() => pick(e, ok)} data-testid="picker-item" style="--cat: var(--cat-{g.cat})">
              <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d={blockIcon(e.label) ?? GENERIC_ICON} /></svg>
              <span class="n">{e.label}</span>
              <span class="tag">{line(av?.n ?? 0, av?.m ?? 0)}</span>
            </button>
          {/each}
        </div>
      </section>
    {:else}
      {#if !tpls.length}<p class="none" data-testid="picker-empty">{tr("editor.add.noMatch")}</p>{/if}
    {/each}
  </div>
  </div>
  </div>
</div>

<style>
  .backdrop { position: fixed; inset: 0; z-index: 20; }
  .dlg { position: fixed; z-index: 21; left: 50%; top: 10%; transform: translateX(-50%); width: min(740px, 94vw); max-height: 80vh; display: flex; flex-direction: column; gap: 12px; padding: 16px; border-radius: 16px;
    background: var(--color-separator); border: 1px solid var(--color-track); box-shadow: var(--shadow-popover, 0 14px 40px rgba(0, 0, 0, 0.6)); }
  .dlg.narrow { width: min(420px, 96vw); }
  .h { display: flex; align-items: center; margin: 0 2px; flex: none; }
  h2 { flex: 1; margin: 0; font-size: 17px; font-weight: 700; }
  .x { width: 32px; height: 32px; border-radius: 50%; display: grid; place-items: center; background: var(--fill); color: var(--muted); }
  .search { flex: none; height: 40px; border-radius: 10px; padding: 0 12px; background: var(--fill); color: var(--color-text); border: 0; font-size: 15px; }
  .main { display: flex; gap: 14px; min-height: 0; flex: 1; }
  .right { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 12px; }
  /* the type filter: a scrollable menu down the left */
  .chips { flex: none; width: 156px; display: flex; flex-direction: column; gap: 4px; overflow-y: auto; max-height: 60vh; padding-right: 4px; }
  .dlg.narrow .chips { width: 104px; }
  .chip { flex: none; min-height: 34px; padding: 0 12px; border-radius: 10px; background: transparent; color: var(--muted); font-size: 13px; text-align: left; }
  .chip.on { background: var(--color-accent); color: #fff; font-weight: 600; }
  .body { flex: 1; overflow-y: auto; display: flex; flex-direction: column; gap: 14px; min-height: 0; }
  h3 { margin: 0 2px 8px; font-size: 13px; font-weight: 600; color: var(--muted); display: flex; align-items: center; gap: 8px; }
  .dot { width: 8px; height: 8px; border-radius: 50%; background: var(--cat); }
  .grid { display: grid; gap: 8px; }
  .opt { height: 96px; border-radius: var(--radius-tile); background: var(--fill); display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 4px; padding: 6px; color: var(--cat); }
  .opt .n { font-size: 14px; font-weight: 600; color: var(--color-text); text-align: center; }
  .opt .tag { font-size: 12px; color: var(--muted); }
  .opt.used { opacity: 0.45; cursor: default; }
  .opt:focus-visible, .chip:focus-visible, .search:focus-visible { outline: 3px solid color-mix(in srgb, var(--color-accent) 50%, transparent); }
  .none { margin: 12px 0; text-align: center; color: var(--muted); }
</style>
