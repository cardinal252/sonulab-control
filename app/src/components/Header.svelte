<script lang="ts">
  import { store } from "../lib/store.svelte";
  import { sourceLabel } from "../lib/api";
  import { viewport } from "../lib/viewport.svelte";
  import { currentPreset, presetLabel, presetList } from "../lib/model";
  import MasterCluster from "./MasterCluster.svelte";
  import { librarySheet } from "../lib/librarysheet.svelte";
  const preset = $derived.by(() => {
    void store.rev;
    if (!store.tree) return { name: "", label: "" };
    const name = currentPreset(store.tree);
    const i = presetList(store.tree).find((p) => p.name === name)?.index;
    return { name, label: i === undefined ? "" : presetLabel(i, store.footswitches) };
  });
  const open = $derived(viewport.narrow ? store.drawerOpen : store.sidebarOpen);
</script>

<header>
  <div class="left">
    <button type="button" class="icon" aria-label="Show or hide presets sidebar" aria-pressed={open} data-testid="sidebar-toggle"
      onclick={() => store.toggleSidebar(viewport.narrow)}>
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="3" /><path d="M9.5 5v14" /></svg>
    </button>
    <button type="button" class="icon" aria-label="Undo" title={store.canUndo ? `Undo: ${store.undoLabel}` : "Nothing to undo"} disabled={!store.canUndo} data-testid="undo" onclick={() => store.undo()}>
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 14L4 9l5-5" /><path d="M4 9h10a6 6 0 0 1 0 12h-3" /></svg>
    </button>
    <button type="button" class="icon" aria-label="Redo" title={store.canRedo ? `Redo: ${store.redoLabel}` : "Nothing to redo"} disabled={!store.canRedo} data-testid="redo" onclick={() => store.redo()}>
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 14l5-5-5-5" /><path d="M20 9H10a6 6 0 0 0 0 12h3" /></svg>
    </button>
    <button type="button" class="icon ab" class:on={store.compare !== null} aria-label="Compare A/B" aria-pressed={store.compare !== null} title={store.compare === "saved" ? "Showing the saved preset (A). Press to show your edits (B)." : store.compare === "edited" ? "Showing your edits (B). Press to show the saved preset (A)." : "Flip between the saved preset and your edits"} disabled={!store.dirty && store.compare === null} data-testid="compare" onclick={() => store.toggleCompare()}>
      <span aria-hidden="true">{store.compare === "saved" ? "A" : store.compare === "edited" ? "B" : "A/B"}</span>
    </button>
  </div>
  <div class="mid">
    <button type="button" class="icon" aria-label="Previous preset" onclick={() => store.stepPreset(-1)}>
      <svg width="12" height="18" viewBox="0 0 12 18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 2L2 9l7 7" /></svg>
    </button>
    <div class="title" data-testid="current-preset">
      <div class="name">{preset.name}</div>
      <div class="sub">{preset.label ? `Preset ${preset.label}` : "Preset"}{#if store.dirty}<span aria-hidden="true">·</span><span class="edited" data-testid="edited"><i></i>Edited</span>{/if}</div>
    </div>
    <button type="button" class="icon" aria-label="Next preset" onclick={() => store.stepPreset(1)}>
      <svg width="12" height="18" viewBox="0 0 12 18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 2l7 7-7 7" /></svg>
    </button>
  </div>
  <div class="right">
    {#if viewport.wide}<MasterCluster />{/if}
    <span class="conn"><i></i>{viewport.wide ? "PRO" : store.name}<span class="badge">{sourceLabel(store.source)}</span></span>
    <button type="button" class="icon" aria-label="Library and setlists" title="Library, changes and setlists" data-testid="open-library" onclick={() => librarySheet.show("library")}>
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 4h4v16H5zM11 4h4v16h-4z" /><path d="M17.5 5.2l3.6 1 -3.3 13.6-3.6-1z" /></svg>
    </button>
    <button type="button" class="icon" aria-label="Live mode" title="Live mode" data-testid="live" onclick={() => store.enterLive()}>
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="2.4" fill="currentColor" /><path d="M7.8 7.8a6 6 0 0 0 0 8.4M16.2 7.8a6 6 0 0 1 0 8.4M4.9 4.9a10 10 0 0 0 0 14.2M19.1 4.9a10 10 0 0 1 0 14.2" /></svg>
    </button>
    <button type="button" class="icon" aria-label="Settings" data-testid="open-settings" onclick={() => store.openSettings()}>
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10.2 4.6 L10.6 1.9 L13.4 1.9 L13.8 4.6 L16.0 5.5 L18.2 3.9 L20.1 5.8 L18.5 8.0 L19.4 10.2 L22.1 10.6 L22.1 13.4 L19.4 13.8 L18.5 16.0 L20.1 18.2 L18.2 20.1 L16.0 18.5 L13.8 19.4 L13.4 22.1 L10.6 22.1 L10.2 19.4 L8.0 18.5 L5.8 20.1 L3.9 18.2 L5.5 16.0 L4.6 13.8 L1.9 13.4 L1.9 10.6 L4.6 10.2 L5.5 8.0 L3.9 5.8 L5.8 3.9 L8.0 5.5Z" /><circle cx="12" cy="12" r="3" /></svg>
    </button>
    <button type="button" class="icon save" class:dirty={store.dirty} disabled={!store.dirty} aria-label="Save" data-testid="save"
      title={store.canSave ? (store.dirty ? "Save the current state into this preset" : "Save (no unsaved changes)") : "Saving is only available in the simulator for now"}
      onclick={() => store.savePreset()}>
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 3h11l4 4v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z" /><path d="M8 3v5h7V3" /><path d="M8 21v-7h8v7" /></svg>
    </button>
    <button type="button" class="icon" aria-label="Disconnect" title="Disconnect" data-testid="disconnect" onclick={() => store.requestDisconnect()}>
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v9" /><path d="M6.4 6.6a8 8 0 1 0 11.2 0" /></svg>
    </button>
  </div>
</header>

<style>
  header { grid-area: head; flex: none; height: var(--size-toolbar); display: flex; align-items: center; padding: 0 16px; background: var(--color-toolbar); border-bottom: 1px solid var(--hairline); }
  .left { flex: 1; display: flex; align-items: center; gap: 8px; }
  .right { flex: 1; display: flex; align-items: center; justify-content: flex-end; gap: 12px; }
  .mid { flex: none; display: flex; align-items: center; justify-content: center; gap: 4px; min-width: 0; }
  .icon.save.dirty { color: var(--color-accent); background: var(--fill); }
  .icon { width: var(--size-touch); height: var(--size-touch); border-radius: var(--radius-control); display: grid; place-items: center; color: var(--muted); flex: none; }
  .icon:disabled { opacity: 0.35; }
  .ab { width: auto; min-width: var(--size-touch); padding: 0 8px; font-size: 12px; font-weight: 700; }
  .ab.on { background: var(--color-accent); color: var(--color-white); }
  .title { text-align: center; min-width: 0; max-width: 280px; }
  .name { font-size: 15px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .sub { font-size: 11px; color: var(--muted); display: flex; align-items: center; justify-content: center; gap: 6px; }
  .edited { display: flex; align-items: center; gap: 4px; color: var(--color-warning); }
  .edited i { width: 6px; height: 6px; border-radius: 50%; background: var(--color-warning); }
  .conn { display: flex; align-items: center; gap: 6px; font-size: 12px; color: var(--muted); white-space: nowrap; }
  .conn i { width: 7px; height: 7px; border-radius: 50%; background: var(--color-success); }
  .badge { font-size: 11px; padding: 2px 8px; border-radius: 99px; background: var(--fill); color: var(--muted); }
  /* Undo, redo, A/B and Library add four buttons: drop the status text sooner so Save and Disconnect always fit. */
  @media (max-width: 1499px) {
    .right { gap: 8px; }
    .conn { display: none; }
    .left { gap: 0; }
    .left .icon, .right .icon { width: 36px; }
    .left .ab { width: auto; min-width: 36px; padding: 0 4px; }
    .title { max-width: 220px; }
  }
  .right :global(.pill-btn) { flex: none; white-space: nowrap; }
  @media (max-width: 899px) {
    header { padding: 0 8px; }
    .left { flex: none; }
    .mid { flex: 1; }
    .right :global(.pill-btn:not(.primary)) { display: none; }
    .title { max-width: 140px; }
  }
  /* iPhone portrait: icons on one row, the preset name gets a full row of its own below */
  @media (max-width: 599px) {
    header { height: auto; flex-wrap: wrap; padding: 4px 8px 2px; padding-top: max(4px, env(safe-area-inset-top)); }
    .left, .right { flex: 1 1 0; }
    .mid { order: 3; flex: 1 0 100%; }
    .title { max-width: none; flex: 1; }
  }
</style>
