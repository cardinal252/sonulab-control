<script lang="ts">
  import { setDragGhost } from "../lib/dragghost";
  import { store } from "../lib/store.svelte";
  import { viewport } from "../lib/viewport.svelte";
  import { currentPreset, presetLabel, presetSlots } from "../lib/model";
  import { t } from "../lib/i18n.svelte";
  import { expandJsonFiles } from "../lib/zip";
  import PresetSummary from "./PresetSummary.svelte";
  // Every slot, empty ones too (like VoidX); rev: the list changes when presets are reordered, created or deleted.
  const all = $derived.by(() => { void store.rev; return store.tree ? presetSlots(store.tree) : []; });
  const current = $derived.by(() => { void store.rev; return store.tree ? currentPreset(store.tree) : ""; });
  let query = $state("");
  // Searching hides the empty slots.
  const shown = $derived(query.trim() ? all.filter((p) => p.name.toLowerCase().includes(query.trim().toLowerCase())) : all);
  const open = $derived(viewport.narrow ? store.drawerOpen : store.sidebarOpen);
  const banked = $derived(store.footswitches === 3);
  const bank = (i: number) => (banked ? Math.floor(i / 3) : 0);
  // Draggable whenever editing is on; on a real pedal the drop explains why it is refused (store.movePreset / swapPreset).
  const canReorder = $derived(store.editing);
  let dragFrom = $state<number | null>(null);
  // Dropping on the middle of a preset swaps the two; on its top or bottom edge slots the dragged one in there.
  type Hit = { index: number; mode: "swap" | "before" | "after" };
  let over = $state<Hit | null>(null);
  const end = () => { dragFrom = null; over = null; };
  function hit(e: DragEvent, index: number): Hit {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const f = r.height > 0 ? (e.clientY - r.top) / r.height : 0.5;
    return { index, mode: f < 0.25 ? "before" : f > 0.75 ? "after" : "swap" };
  }
  // Right-click (or long-press on touch) opens a menu for that preset, like the chain's block menu.
  let menu = $state<{ x: number; y: number; index: number; name: string } | null>(null);
  let pressTimer: ReturnType<typeof setTimeout> | undefined;
  let menuOpenedAt = 0;
  let swallowClick = false;
  function openMenu(x: number, y: number, index: number, name: string) {
    menuOpenedAt = Date.now();
    menu = { x: Math.min(x, window.innerWidth - 220), y: Math.min(y, window.innerHeight - 140), index, name };
  }
  function ctxMenu(e: MouseEvent, index: number, name: string) { e.preventDefault(); openMenu(e.clientX, e.clientY, index, name); }
  function pressStart(e: PointerEvent, index: number, name: string) {
    if (e.pointerType !== "touch") return;
    clearTimeout(pressTimer);
    pressTimer = setTimeout(() => { swallowClick = true; openMenu(e.clientX, e.clientY, index, name); }, 550);
  }
  const pressEnd = () => clearTimeout(pressTimer);
  const closeMenu = () => (menu = null);
  // Lifting the finger after a long-press clicks what appeared under it; that must not close the menu.
  const scrimClick = () => { if (Date.now() - menuOpenedAt > 400) closeMenu(); };
  // Selection is separate from the active preset: it only chooses what to export and never switches or writes.
  let picking = $state(false);
  let chosen = $state<number[]>([]);
  let anchor: number | null = null;
  const count = $derived(chosen.length);
  const namesChosen = () => all.filter((p) => p.name && chosen.includes(p.index)).map((p) => p.name);
  function toggle(index: number) { chosen = chosen.includes(index) ? chosen.filter((i) => i !== index) : [...chosen, index]; anchor = index; }
  function range(index: number) {
    const from = anchor ?? index;
    const [a, b] = from < index ? [from, index] : [index, from];
    const span = shown.filter((p) => p.name && p.index >= a && p.index <= b).map((p) => p.index);
    chosen = [...new Set([...chosen, ...span])];
  }
  function clearPick() { chosen = []; anchor = null; picking = false; }
  async function exportChosen() { const n = namesChosen(); if (n.length) { const where = await store.exportPresets(n); if (where) clearPick(); } }
  function rowClick(p: { index: number; name: string }, e?: MouseEvent) {
    if (swallowClick) { swallowClick = false; return; }
    if (p.name && e && (e.shiftKey || e.metaKey || e.ctrlKey || picking)) {
      picking = true;
      if (e.shiftKey) range(p.index); else toggle(p.index);
      return;
    }
    if (p.name) void store.selectPreset(p.name);
    else store.beginStore(p.index); // an Empty slot: create a preset here
  }
  let importInput = $state<HTMLInputElement>();
  async function picked(e: Event & { currentTarget: HTMLInputElement }) {
    const files = [...(e.currentTarget.files ?? [])];
    e.currentTarget.value = "";
    const { files: expanded, unreadable } = await expandJsonFiles(files);
    const problem = await store.importPresetFiles(expanded);
    if (problem) store.writeError = problem;
    else if (unreadable.length) store.writeError = t("library.zipUnreadable", { names: unreadable.join(", ") });
  }
  function menuDo(act: "switch" | "create" | "saveas" | "delete" | "export") {
    const m = menu;
    menu = null;
    if (!m) return;
    if (act === "switch") void store.selectPreset(m.name);
    else if (act === "create") store.beginStore(m.index);
    else if (act === "saveas") store.beginSaveAs(m.name);
    else if (act === "export") void store.exportPreset(m.name);
    else store.beginDelete(m.index);
  }
  function drop(h: Hit) {
    const from = dragFrom;
    end();
    if (from === null) return;
    if (h.mode === "swap") { if (from !== h.index) void store.swapPreset(from, h.index); return; }
    const at = h.mode === "before" ? h.index : h.index + 1; // the gap, as a position before removal
    const to = from < at ? at - 1 : at;
    if (to !== from) void store.movePreset(from, to);
  }
</script>

<aside data-testid="preset-list" aria-label={t("chrome.presets.aside")} class:closed={!open} class:drawer={viewport.narrow}>
  <div class="search">
    <label><span class="sr-only">{t("chrome.presets.searchLabel")}</span><input type="search" placeholder={t("chrome.presets.search")} bind:value={query} /></label>
  </div>
  <div class="heading"><span>{t("chrome.presets.heading")}</span>
    <button type="button" class="imp" data-testid="select-presets" aria-pressed={picking} title={t("chrome.presets.selectTip")} onclick={() => (picking ? clearPick() : (picking = true))}>{picking ? t("chrome.common.done") : t("chrome.presets.select")}</button>
    <button type="button" class="imp" data-testid="import-preset" title={t("chrome.presets.importTip")} onclick={() => importInput?.click()}>{t("chrome.presets.import")}</button>
    <input bind:this={importInput} type="file" accept=".json,.zip,application/json,application/zip" multiple hidden data-testid="import-preset-file" onchange={picked} />
  </div>
  <ol>
    {#each shown as p, k (p.index)}
      {#if banked && (k === 0 || bank(p.index) !== bank(shown[k - 1].index))}
        <li class="bank" aria-hidden="true">{t("chrome.presets.bank", { n: String(bank(p.index) + 1).padStart(2, "0") })}</li>
      {/if}
      {@const empty = !p.name}
      <li class="item" class:swap={over?.index === p.index && over.mode === "swap" && dragFrom !== p.index} class:before={over?.index === p.index && over.mode === "before"} class:after={over?.index === p.index && over.mode === "after"} data-testid="preset-drop" ondragover={(e) => { if (dragFrom !== null) { e.preventDefault(); over = hit(e, p.index); } }} ondrop={(e) => { e.preventDefault(); drop(hit(e, p.index)); }}>
        <button type="button" class="row" class:current={p.name === current} class:empty aria-current={p.name === current ? "true" : undefined} aria-pressed={picking && !empty ? chosen.includes(p.index) : undefined} class:picked={chosen.includes(p.index)} data-testid={empty ? "preset-empty" : "preset-item"}
          aria-label={empty ? t("chrome.presets.emptySlotAria", { slot: presetLabel(p.index, store.footswitches) }) : undefined}
          draggable={canReorder && !empty} ondragstart={(e) => { if (!canReorder || empty) return; if (e.dataTransfer) { e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", String(p.index)); } setDragGhost(e, e.currentTarget as HTMLElement, "var(--color-surface)"); dragFrom = p.index; }} ondragend={end}
          oncontextmenu={(e) => ctxMenu(e, p.index, p.name)} onpointerdown={(e) => pressStart(e, p.index, p.name)} onpointerup={pressEnd} onpointercancel={pressEnd} onpointerleave={pressEnd}
          onclick={(e) => rowClick(p, e)}>
          {#if picking && !empty}<input type="checkbox" class="pick" tabindex="-1" aria-label={t("chrome.presets.selectNamed", { name: p.name })} checked={chosen.includes(p.index)} data-testid="preset-check" />{/if}<span class="nm">{empty ? t("chrome.presets.empty") : p.name}</span>{#if p.name === current && store.dirty}<i class="dot" data-testid="preset-dirty" title={t("chrome.presets.unsaved")}></i>{/if}{#if banked}<span class="lbl">{["A", "B", "C"][p.index % 3]}</span>{/if}<span class="sr-only">{presetLabel(p.index, store.footswitches)}</span>
        </button>
      </li>
    {/each}
  </ol>
  <PresetSummary />
  {#if picking}
    <div class="selbar" data-testid="select-bar">
      <span data-testid="select-count">{t("chrome.presets.selected", { count })}</span>
      <button type="button" class="imp" data-testid="export-selected" disabled={!count || !!store.backup} onclick={exportChosen}>{t("chrome.presets.export")}</button>
      <button type="button" class="imp" data-testid="clear-selected" disabled={!count} onclick={() => { chosen = []; anchor = null; }}>{t("chrome.common.clear")}</button>
    </div>
  {/if}
</aside>

<svelte:window onkeydown={(e) => { if (e.key === "Escape") closeMenu(); }} onscroll={closeMenu} onresize={closeMenu} />
{#if menu}
  <div class="scrim" role="presentation" onclick={scrimClick} oncontextmenu={(e) => { e.preventDefault(); closeMenu(); }}></div>
  <div class="menu" role="menu" aria-label={menu.name ? t("chrome.presets.menuNamed", { name: menu.name }) : t("chrome.presets.menuEmpty")} data-testid="preset-menu" style="left: {menu.x}px; top: {menu.y}px">
    {#if !menu.name}
      <button type="button" role="menuitem" data-testid="pmenu-create" onclick={() => menuDo("create")}>{t("chrome.presets.createHere")}</button>
    {:else}
      {#if menu.name !== current}<button type="button" role="menuitem" data-testid="pmenu-switch" onclick={() => menuDo("switch")}>{t("chrome.presets.switchTo")}</button>{/if}
      <button type="button" role="menuitem" data-testid="pmenu-export" onclick={() => menuDo("export")}>{t("chrome.presets.export")}</button>
      <button type="button" role="menuitem" data-testid="pmenu-saveas" onclick={() => menuDo("saveas")}>{t("chrome.presets.saveAs")}</button>
      <button type="button" role="menuitem" data-testid="pmenu-delete" class="danger" onclick={() => menuDo("delete")}>{t("chrome.presets.delete")}</button>
    {/if}
  </div>
{/if}

<style>
  .scrim { position: fixed; inset: 0; z-index: 40; }
  .menu { position: fixed; z-index: 41; min-width: 190px; padding: 6px; border-radius: 12px; background: var(--color-separator); border: 1px solid var(--color-track); box-shadow: 0 10px 30px rgba(0, 0, 0, 0.45); display: flex; flex-direction: column; }
  .menu button { text-align: left; min-height: 40px; padding: 0 12px; border: 0; border-radius: 8px; background: transparent; color: inherit; font: inherit; font-size: 14px; }
  .menu button:hover:not(:disabled) { background: var(--fill); }
  .menu button:disabled { color: var(--color-text-tertiary); }
  .menu .danger { color: var(--color-danger); }
  aside { width: var(--size-sidebar); flex: none; background: var(--color-sidebar); border-right: 1px solid var(--hairline); display: flex; flex-direction: column; min-height: 0; }
  aside.closed { display: none; }
  .search { padding: 14px 12px 8px; }
  input { width: 100%; height: 36px; padding: 0 12px; border-radius: var(--radius-control); border: 0; background: var(--fill); color: var(--color-text); font: inherit; }
  .heading { padding: 6px 20px 4px; font-size: 11px; font-weight: 600; color: var(--muted); display: flex; align-items: center; justify-content: space-between; }
  .row.picked { background: var(--fill); }
  .pick { width: 16px; height: 16px; flex: none; margin: 0 8px 0 0; pointer-events: none; }
  .selbar { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 8px 16px; border-top: 1px solid var(--hairline); font-size: 12px; color: var(--muted); }
  .imp { font-size: 12px; font-weight: 600; color: var(--color-accent); min-height: 28px; padding: 0 6px; border-radius: 6px; }
  ol { list-style: none; margin: 0; padding: 0 8px 12px; flex: 1; overflow: auto; }
  .bank { padding: 12px 10px 4px; font-size: 11px; font-weight: 600; color: var(--muted); }
  .item.swap { outline: 2px solid var(--color-accent); outline-offset: -2px; border-radius: var(--radius-control); }
  .item.before { box-shadow: 0 -2px 0 0 var(--color-accent); }
  .item.after { box-shadow: 0 2px 0 0 var(--color-accent); }
  .item { display: flex; align-items: center; }
  .row { flex: 1; min-width: 0; width: 100%; text-align: left; min-height: var(--size-touch); display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 0 10px; border-radius: var(--radius-control); font-size: 13px; }
  .row.empty { color: var(--color-text-tertiary); }
  .row.empty .nm { font-style: italic; }
  .row.empty:hover { color: var(--color-text); }
  .row.current { background: var(--color-accent); color: var(--color-white); }
  .lbl { font-size: 11px; color: var(--muted); flex: none; }
  .current .lbl { color: var(--color-white); }
  .dot { width: 7px; height: 7px; border-radius: 50%; background: var(--color-warning); flex: none; }
  .nm { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  @media (max-width: 1199px) { aside { width: var(--size-sidebar-medium); } }
  @media (max-width: 899px) {
    aside.drawer { position: absolute; z-index: 5; top: var(--size-toolbar); bottom: 0; left: 0; width: min(300px, 85vw); box-shadow: 0 14px 40px rgba(0, 0, 0, 0.6); }
  }
</style>
