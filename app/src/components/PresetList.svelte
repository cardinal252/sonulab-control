<script lang="ts">
  import { store } from "../lib/store.svelte";
  import { viewport } from "../lib/viewport.svelte";
  import { currentPreset, presetList } from "../lib/model";
  const all = $derived.by(() => { void store.rev; return store.tree ? presetList(store.tree) : []; }); // rev: the list changes when presets are reordered
  const current = $derived.by(() => { void store.rev; return store.tree ? currentPreset(store.tree) : ""; });
  let query = $state("");
  const shown = $derived(all.filter((p) => p.name.toLowerCase().includes(query.trim().toLowerCase())));
  const open = $derived(viewport.narrow ? store.drawerOpen : store.sidebarOpen);
  const bank = (i: number) => Math.floor(i / 3);
  const canReorder = $derived(store.editing && store.source === "sim");
  let dragFrom = $state<number | null>(null);
  let over = $state<number | null>(null);
  const end = () => { dragFrom = null; over = null; };
  function drop(to: number) {
    const from = dragFrom;
    end();
    if (from !== null && from !== to) void store.movePreset(from, to);
  }
</script>

<aside data-testid="preset-list" aria-label="Presets" class:closed={!open} class:drawer={viewport.narrow}>
  <div class="search">
    <label><span class="sr-only">Search presets</span><input type="search" placeholder="Search" bind:value={query} /></label>
  </div>
  <div class="heading">Presets</div>
  <ol>
    {#each shown as p, k (p.index)}
      {#if k === 0 || bank(p.index) !== bank(shown[k - 1].index)}
        <li class="bank" aria-hidden="true">Bank {String(bank(p.index) + 1).padStart(2, "0")}</li>
      {/if}
      <li class="item" class:over={over === p.index && dragFrom !== p.index} ondragover={(e) => { if (dragFrom !== null) { e.preventDefault(); over = p.index; } }} ondrop={(e) => { e.preventDefault(); drop(p.index); }}>
        <button type="button" class="row" class:current={p.name === current} aria-current={p.name === current ? "true" : undefined} data-testid="preset-item"
          draggable={canReorder} ondragstart={() => { if (canReorder) dragFrom = p.index; }} ondragend={end}
          onclick={() => store.selectPreset(p.name)}>
          <span class="nm">{p.name}</span>{#if p.name === current && store.dirty}<i class="dot" data-testid="preset-dirty" title="Unsaved changes"></i>{/if}<span class="lbl">{["A", "B", "C"][p.index % 3]}</span><span class="sr-only">{String(bank(p.index) + 1).padStart(2, "0")}{["A", "B", "C"][p.index % 3]}</span>
        </button>
      </li>
    {/each}
  </ol>
</aside>

<style>
  aside { width: var(--size-sidebar); flex: none; background: var(--color-sidebar); border-right: 1px solid var(--hairline); display: flex; flex-direction: column; min-height: 0; }
  aside.closed { display: none; }
  .search { padding: 14px 12px 8px; }
  input { width: 100%; height: 36px; padding: 0 12px; border-radius: var(--radius-control); border: 0; background: var(--fill); color: var(--color-text); font: inherit; }
  .heading { padding: 6px 20px 4px; font-size: 11px; font-weight: 600; color: var(--muted); }
  ol { list-style: none; margin: 0; padding: 0 8px 12px; flex: 1; overflow: auto; }
  .bank { padding: 12px 10px 4px; font-size: 11px; font-weight: 600; color: var(--muted); }
  .item.over { box-shadow: 0 2px 0 0 var(--color-accent); border-radius: var(--radius-control); }
  .row { width: 100%; text-align: left; min-height: var(--size-touch); display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 0 10px; border-radius: var(--radius-control); font-size: 13px; }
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
