<script lang="ts">
  import { tick } from "svelte";
  import { store } from "../lib/store.svelte";
  import { chainSlots, isBlockOn } from "../lib/model";
  import { hasSpecialRouting, neighbourSlot, parseChain } from "../lib/chain";
  import { GENERIC_ICON, blockIcon, blockName, effectiveBlock } from "../lib/blocks";
  import AddEffect from "./AddEffect.svelte";
  const slots = $derived.by(() => { void store.rev; return store.tree ? chainSlots(store.tree) : []; });
  const chain = $derived.by(() => { void store.rev; return store.tree ? parseChain(store.tree) : null; });
  const on = (path: string) => { void store.rev; return store.tree ? isBlockOn(store.tree, effectiveBlock(store.tree, path)) : null; };
  const name = (path: string) => { void store.rev; return store.tree ? blockName(store.tree, path) : ""; };
  const locked = (i: number) => chain?.fixed[i] ?? false;

  let dragFrom = $state<number | null>(null);
  let over = $state<number | null>(null);
  let picker = $state<number | null>(null);
  const endDrag = () => { dragFrom = null; over = null; };

  function dragStart(e: DragEvent, i: number) {
    if (!store.requireEditing("rearrange effects")) return e.preventDefault();
    if (locked(i)) { store.notice = "This block is locked in place."; return e.preventDefault(); }
    dragFrom = i;
    if (e.dataTransfer) { e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", String(i)); }
  }
  function dragOver(e: DragEvent, i: number) {
    if (dragFrom === null || locked(i)) return; // no preventDefault: the drop is refused
    e.preventDefault();
    over = i;
  }
  function drop(e: DragEvent, i: number) {
    e.preventDefault();
    const from = dragFrom;
    endDrag();
    if (from !== null && from !== i) void store.moveBlock(from, i);
  }
  function dropTrash(e: DragEvent) {
    e.preventDefault();
    const from = dragFrom;
    endDrag();
    if (from !== null) void store.removeBlock(from);
  }
  async function key(e: KeyboardEvent, i: number) {
    if (!store.editing || !chain) return;
    const dir = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0;
    if (dir) {
      e.preventDefault();
      if (locked(i)) { store.notice = "This block is locked in place."; return; }
      const to = neighbourSlot(chain, i, dir);
      if (to === null) return;
      if (await store.moveBlock(i, to)) { await tick(); document.querySelector<HTMLElement>(`[data-slot="${to}"]`)?.focus(); }
    } else if (e.key === "Delete" || e.key === "Backspace") {
      e.preventDefault();
      if (locked(i)) { store.notice = "This block is locked in place."; return; }
      void store.removeBlock(i);
    }
  }
  function openPicker(i: number) {
    if (store.requireEditing("add effects")) picker = i;
  }
</script>

<section aria-label="Signal chain" class="chain" data-testid="chain">
  <div class="cap">Signal chain
    {#if chain && hasSpecialRouting(chain)}<span class="special" data-testid="special-routing" title="This chain uses routing the app does not understand. It is kept as is and cannot be edited here.">special routing</span>{/if}
  </div>
  <div class="strip">
    {#each slots as s (s.index)}
      <div class="slot" class:over={over === s.index && dragFrom !== s.index} role="presentation" ondragover={(e) => dragOver(e, s.index)} ondrop={(e) => drop(e, s.index)} data-testid="slot-drop">
        {#if s.path}
          {@const state = on(s.path)}
          {@const n = name(s.path)}
          <button class="tile" class:sel={store.selected === s.path} class:off={state !== true} class:drag={dragFrom === s.index} data-testid="chain-slot" data-slot={s.index}
            aria-pressed={store.selected === s.path} aria-label={n} aria-keyshortcuts="ArrowLeft ArrowRight Delete"
            draggable={store.editing && !locked(s.index)} ondragstart={(e) => dragStart(e, s.index)} ondragend={endDrag}
            onkeydown={(e) => key(e, s.index)} onclick={() => store.select(s.path!)}>
            <span class="top">
              <i class="led" class:on={state === true}></i>
              {#if locked(s.index)}<svg width="10" height="10" viewBox="0 0 24 24" fill="currentColor" role="img" aria-label="Locked in place"><rect x="4" y="10" width="16" height="11" rx="2.5" /><path d="M8 10V8a4 4 0 0 1 8 0v2" fill="none" stroke="currentColor" stroke-width="3" /></svg>{/if}
            </span>
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d={blockIcon(n) ?? GENERIC_ICON} /></svg>
            <span class="nm">{n}</span>
          </button>
        {:else}
          <button type="button" class="empty" data-testid="empty-slot" data-slot={s.index} aria-label="Add a block to empty slot {s.index + 1}" disabled={locked(s.index)} onclick={() => openPicker(s.index)}>+</button>
        {/if}
      </div>
    {/each}
  </div>
  {#if dragFrom !== null}
    <div class="trash" role="region" aria-label="Drop here to remove the block" data-testid="trash" ondragover={(e) => e.preventDefault()} ondrop={dropTrash}>
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" /></svg>
      Drop here to remove from chain
    </div>
  {/if}
</section>
{#if picker !== null}<AddEffect slot={picker} onclose={() => (picker = null)} />{/if}

<style>
  .chain { flex: none; padding: 22px 28px 0; }
  .cap { font-size: 11px; font-weight: 600; color: var(--muted); margin: 0 0 8px 4px; }
  .special { margin-left: 8px; padding: 1px 8px; border-radius: 99px; background: var(--fill); color: var(--color-warning); font-weight: 500; }
  .strip { display: flex; align-items: center; gap: 6px; overflow-x: auto; padding: 8px 0 6px; }
  .slot { flex: none; border-radius: var(--radius-tile); }
  .slot.over { box-shadow: -4px 0 0 0 var(--color-accent); }
  .tile { width: 68px; height: 84px; flex: none; padding: 8px 5px 7px; border-radius: var(--radius-tile); display: flex; flex-direction: column; justify-content: space-between; align-items: center; background: var(--color-surface); color: var(--color-text); }
  .tile.off { color: var(--muted); }
  .tile.sel { background: var(--color-accent); color: var(--color-white); }
  .tile.drag { transform: translateY(-6px) scale(1.06); box-shadow: 0 10px 24px rgba(0, 0, 0, 0.6); outline: 2px solid var(--color-danger); outline-offset: 1px; }
  .top { width: 100%; display: flex; justify-content: space-between; align-items: center; min-height: 10px; color: var(--muted); }
  .sel .top { color: var(--color-white); }
  .led { width: 6px; height: 6px; border-radius: 50%; background: var(--color-text-tertiary); }
  .led.on { background: var(--color-success); }
  .nm { font-size: 11px; line-height: 1.15; font-weight: 500; text-align: center; }
  .empty { width: var(--size-touch); height: 84px; flex: none; border-radius: var(--radius-tile); border: 1.5px dashed var(--color-track); color: var(--muted); font-size: 18px; }
  .trash { margin-top: 6px; height: var(--size-touch); border-radius: var(--radius-tile); border: 1.5px dashed var(--color-danger); background: color-mix(in srgb, var(--color-danger) 12%, transparent); color: var(--color-danger); display: flex; align-items: center; justify-content: center; gap: 8px; font-size: 13px; font-weight: 500; }
  @media (max-width: 899px) { .chain { padding: 16px 16px 0; } }
</style>
