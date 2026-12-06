<script lang="ts">
  import { untrack } from "svelte";
  import { store } from "../lib/store.svelte";
  import { controllers, linkTargets } from "../lib/midimap";
  const list = $derived.by(() => { void store.rev; return store.tree ? controllers(store.tree) : []; });
  const targets = $derived.by(() => { void store.rev; return store.tree ? linkTargets(store.tree) : []; });
  let ctl = $state("");
  let slot = $state(1);
  let cc = $state(40);
  let target = $state("");
  let min = $state(0);
  let max = $state(100);
  const canEdit = $derived(store.editing);
  const current = $derived(list.find((c) => c.path === ctl));
  const ready = $derived(!!current && current.source !== ""); // a controller the pedal never set up reports leftover bytes
  const link = $derived(current?.links.find((l) => l.slot === slot));
  const valid = $derived(!!current && target !== "" && Number.isInteger(cc) && cc >= 32 && cc <= 127 && min >= 0 && max <= 100);
  // Picking a controller shows what it already does: its CC and the link in the chosen slot.
  $effect(() => {
    if (!ctl && list.length) ctl = list[0].path;
  });
  $effect(() => {
    void ctl; void slot; // only a change of controller or link reloads the form, not every value change on the pedal
    untrack(() => {
      const c = list.find((x) => x.path === ctl);
      if (c?.cc != null && c.source === "MIDI CC") cc = c.cc;
      const l = c?.links.find((x) => x.slot === slot);
      target = l?.path ?? ""; min = l?.min ?? 0; max = l?.max ?? 100;
    });
  });
</script>

{#if list.length}
  <div data-testid="controller-assign" class="wrap">
    <h3>Assign a CC to a parameter</h3>
    <div class="card">
      <div class="row">
        <select aria-label="Controller" data-testid="ctl-select" disabled={!canEdit} bind:value={ctl}>
          {#each list as c (c.path)}<option value={c.path}>{c.label}{c.source === "MIDI CC" && c.cc != null ? ` (CC ${c.cc})` : ""}</option>{/each}
        </select>
        <select aria-label="Link" data-testid="ctl-slot" class="narrow" disabled={!canEdit} bind:value={slot}>
          {#each [1, 2, 3] as k (k)}<option value={k}>Link {k}</option>{/each}
        </select>
      </div>
      <div class="row">
        <label class="num ed">CC <input type="number" min="32" max="127" bind:value={cc} aria-label="CC number" data-testid="ctl-cc" disabled={!canEdit} /></label>
        <select aria-label="Parameter" data-testid="ctl-target" disabled={!canEdit} bind:value={target}>
          <option value="">None (link cleared)</option>
          {#each targets as p (p.path)}<option value={p.path}>{p.label}</option>{/each}
        </select>
      </div>
      <div class="row">
        <label class="num ed">Min <input type="number" min="0" max="100" bind:value={min} aria-label="Minimum percent" data-testid="ctl-min" disabled={!canEdit} />%</label>
        <label class="num ed">Max <input type="number" min="0" max="100" bind:value={max} aria-label="Maximum percent" data-testid="ctl-max" disabled={!canEdit} />%</label>
        <span class="grow"></span>
        <button type="button" data-testid="ctl-go" disabled={!canEdit || !ready || (target !== "" && !valid)}
          onclick={() => store.assignController(ctl, { slot, cc, target, min, max })}>{target === "" ? (link ? "Clear link" : "Clear") : "Assign"}</button>
      </div>
    </div>
    <p class="note" data-testid="ctl-note">{#if !ready && current}{current.label} has not been set up on the pedal (its source reads as leftover bytes): set it up once in VoidX, then it can be assigned here.{:else if !store.editing}Unlock editing to assign CCs. {/if}A controller listens to one CC number from 32 to 127, so all its links share it, and drives up to three parameters over a min to max range. Writing the controllers was confirmed over USB, but what a CC then does on the pedal is not tested yet.</p>
  </div>
{/if}

<style>
  .wrap { display: contents; }
  h3 { margin: 0 0 6px 14px; font-size: 11px; font-weight: 600; color: var(--muted); }
  .card { background: var(--color-surface); border-radius: var(--radius-group); overflow: hidden; }
  .row { min-height: 44px; padding: 0 14px; display: flex; align-items: center; gap: 12px; border-bottom: 1px solid var(--color-separator); }
  .row:last-child { border-bottom: 0; }
  .num { flex: none; color: var(--muted); font-size: 13px; }
  .ed { display: flex; align-items: center; gap: 6px; }
  .grow { flex: 1; }
  input { width: 56px; min-height: 30px; padding: 0 6px; border: 0; border-radius: var(--radius-control); background: var(--fill); color: inherit; font: inherit; }
  select { flex: 1; min-width: 0; min-height: 36px; padding: 0 8px; border: 0; border-radius: var(--radius-control); background: var(--fill); color: inherit; font: inherit; }
  select.narrow { flex: none; width: 110px; }
  button { min-height: 36px; padding: 0 14px; border: 0; border-radius: var(--radius-control); background: var(--fill); color: inherit; font: inherit; }
  button:disabled { opacity: 0.5; }
  .note { margin: 6px 14px 0; font-size: 11px; color: var(--color-text-tertiary); }
</style>
