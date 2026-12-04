<script lang="ts">
  import { store } from "../lib/store.svelte";
  import { viewport } from "../lib/viewport.svelte";
  import { currentPreset, presetLabel, presetList } from "../lib/model";
  import EditToggle from "./EditToggle.svelte";
  import MasterCluster from "./MasterCluster.svelte";
  const preset = $derived.by(() => {
    void store.rev;
    if (!store.tree) return { name: "", label: "" };
    const name = currentPreset(store.tree);
    const i = presetList(store.tree).find((p) => p.name === name)?.index;
    return { name, label: i === undefined ? "" : presetLabel(i) };
  });
  const open = $derived(viewport.narrow ? store.drawerOpen : store.sidebarOpen);
</script>

<header>
  <div class="left">
    <button type="button" class="icon" aria-label="Show or hide presets sidebar" aria-pressed={open} data-testid="sidebar-toggle"
      onclick={() => store.toggleSidebar(viewport.narrow)}>
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="3" /><path d="M9.5 5v14" /></svg>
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
    <span class="conn"><i></i>{viewport.wide ? "PRO" : store.name}<span class="badge">{store.source === "usb" ? "USB" : store.source === "ble" ? "Bluetooth" : "Demo"}</span></span>
    <EditToggle />
    <button type="button" class="pill-btn tuner" data-testid="tuner" onclick={() => store.openTuner()}>Tuner</button>
    <button type="button" class="icon" aria-label="Settings" data-testid="open-settings" onclick={() => store.openSettings()}>
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3" /><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1L7 17M17 7l2.1-2.1" /></svg>
    </button>
    <button type="button" class="pill-btn" class:primary={store.dirty} disabled={!store.dirty} data-testid="save"
      title={store.canSave ? "Save the current state into this preset" : "Saving is only available in the simulator for now"}
      onclick={() => store.savePreset()}>Save</button>
    <button type="button" class="pill-btn" onclick={() => store.requestDisconnect()}>Disconnect</button>
  </div>
</header>

<style>
  header { grid-area: head; flex: none; height: var(--size-toolbar); display: flex; align-items: center; padding: 0 16px; background: var(--color-toolbar); border-bottom: 1px solid var(--color-black); }
  .left { flex: 1; display: flex; align-items: center; gap: 8px; }
  .right { flex: 1; display: flex; align-items: center; justify-content: flex-end; gap: 12px; }
  .mid { flex: none; display: flex; align-items: center; justify-content: center; gap: 4px; min-width: 0; }
  .icon { width: var(--size-touch); height: var(--size-touch); border-radius: var(--radius-control); display: grid; place-items: center; color: var(--muted); flex: none; }
  .icon:disabled { opacity: 0.5; }
  .title { text-align: center; min-width: 0; max-width: 280px; }
  .name { font-size: 15px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .sub { font-size: 11px; color: var(--muted); display: flex; align-items: center; justify-content: center; gap: 6px; }
  .edited { display: flex; align-items: center; gap: 4px; color: var(--color-warning); }
  .edited i { width: 6px; height: 6px; border-radius: 50%; background: var(--color-warning); }
  .conn { display: flex; align-items: center; gap: 6px; font-size: 12px; color: var(--muted); white-space: nowrap; }
  .conn i { width: 7px; height: 7px; border-radius: 50%; background: var(--color-success); }
  .badge { font-size: 11px; padding: 2px 8px; border-radius: 99px; background: var(--fill); color: var(--muted); }
  @media (max-width: 1199px) {
    .right { gap: 8px; }
    .conn { display: none; }
  }
  @media (max-width: 899px) {
    header { padding: 0 8px; }
    .left { flex: none; }
    .mid { flex: 1; }
    .right :global(.pill-btn:not(.primary)) { display: none; }
    .title { max-width: 140px; }
  }
</style>
