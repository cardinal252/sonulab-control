<script lang="ts">
  import { tick } from "svelte";
  import { store } from "../lib/store.svelte";
  import BlockPanel from "./BlockPanel.svelte";
  import { t } from "../lib/i18n.svelte";


  let dock: HTMLDivElement | undefined = $state();
  const MIN = 160;
  /** Room kept above the dock when expanded: the app header, so the editor is "near full screen". */
  const TOP_ROOM = 96;
  const maxH = () => Math.max(MIN, (typeof window === "undefined" ? 900 : window.innerHeight) - TOP_ROOM);
  const clamp = (h: number) => Math.max(MIN, Math.min(h, maxH()));
  const expanded = $derived(store.editorHeight !== null && store.editorHeight >= maxH() - 4);
  /** Toggle between near full screen and the default (shared) layout. */
  function toggleExpand() { store.editorHeight = expanded ? null : maxH(); }
  let drag: { y: number; h: number } | null = null;
  function down(e: PointerEvent) {
    drag = { y: e.clientY, h: dock?.offsetHeight ?? 400 };
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
  }
  function move(e: PointerEvent) {
    if (drag) store.editorHeight = clamp(drag.h + (drag.y - e.clientY));
  }
  function up() { drag = null; }
  function keyResize(e: KeyboardEvent) {
    const step = e.key === "ArrowUp" ? 24 : e.key === "ArrowDown" ? -24 : 0;
    if (!step) return;
    e.preventDefault();
    store.editorHeight = clamp((store.editorHeight ?? dock?.offsetHeight ?? 400) + step);
  }
  const TILE = '[data-testid="chain-slot"], [data-testid="pill-out"]';
  const selectedTile = () => document.querySelector<HTMLElement>(`:is(${TILE})[aria-pressed="true"]`);
  const dialogOpen = () => !!document.querySelector('[role="dialog"], [role="alertdialog"], [role="listbox"]');
  // Esc closes the editor, unless a dialog or list that owns Esc is open, and hands focus back to the block's tile.
  function esc(e: KeyboardEvent) {
    if (e.key !== "Escape" || store.selected === null || e.defaultPrevented || dialogOpen()) return;
    const tile = selectedTile();
    store.closeEditor();
    tile?.focus();
  }
  // Cmd/Ctrl+, opens the editor (the block's parameters) for the focused tile; with it already open, moves focus into it.
  async function open(e: KeyboardEvent) {
    if (e.key !== "," || !(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey || e.defaultPrevented || dialogOpen()) return;
    const tile = (document.activeElement as HTMLElement | null)?.closest<HTMLElement>(TILE) ?? null;
    if (tile && tile.getAttribute("aria-pressed") !== "true") tile.click(); // selecting opens the editor
    else if (store.selected === null) return;
    e.preventDefault();
    await tick();
    dock?.querySelector<HTMLElement>('[role="slider"], input, select, button:not(.x)')?.focus();
  }
</script>

<svelte:window onkeydown={(e) => { esc(e); void open(e); }} />

{#if store.selected !== null}
  <div class="dock" bind:this={dock} data-testid="editor-dock" style={store.editorHeight === null ? "" : `flex: none; height: ${store.editorHeight}px`}>
    <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
    <div class="grab" role="separator" aria-orientation="horizontal" aria-label={t("chrome.dock.resize")} tabindex="0" data-testid="editor-grabber"
      onpointerdown={down} onpointermove={move} onpointerup={up} onpointercancel={up} onkeydown={keyResize} ondblclick={toggleExpand}><i></i></div>
    <button type="button" class="x expand" aria-label={expanded ? t("chrome.dock.restore") : t("chrome.dock.expand")} aria-pressed={expanded} data-testid="expand-editor" onclick={toggleExpand}>
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">{#if expanded}<path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5" />{:else}<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />{/if}</svg>
    </button>
    <button type="button" class="x" aria-label={t("chrome.dock.close")} data-testid="close-editor" onclick={() => store.closeEditor()}>
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
    </button>
    <BlockPanel />
  </div>
{/if}

<style>
  .dock { position: relative; flex: 1; min-height: 240px; flex-shrink: 0; display: flex; flex-direction: column; background: var(--color-sidebar); border: 1px solid var(--color-separator); border-radius: 14px; margin: 0 28px 12px; overflow: hidden; }
  .x { position: absolute; top: 10px; right: 12px; z-index: 2; width: 32px; height: 32px; border-radius: 50%; display: grid; place-items: center; background: var(--fill); color: var(--muted); }
  .expand { right: 52px; }
  .grab { flex: none; height: 18px; display: grid; place-items: center; cursor: ns-resize; touch-action: none; }
  .grab i { width: 36px; height: 5px; border-radius: 3px; background: var(--color-track); }
  .grab:focus-visible { outline: 3px solid color-mix(in srgb, var(--color-accent) 40%, transparent); }
  @media (max-width: 899px) { .dock { margin: 0 16px 12px; } }
</style>
