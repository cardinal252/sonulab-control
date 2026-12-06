<script lang="ts">
  import { store } from "../lib/store.svelte";
  import { midiMap } from "../lib/midimap";
  const map = $derived.by(() => { void store.rev; return store.tree ? midiMap(store.tree) : null; });
</script>

{#if map}
  <div data-testid="midi-map" class="wrap">
    {#if map.cc.length}
      <div><h3>Control changes the pedal receives (CC)</h3>
        <div class="card">
          {#each map.cc as r (r.path)}
            <div class="row" data-testid="midi-cc">{#if store.devMode}
              <label class="num ed">CC <input type="number" min="0" max="127" value={r.cc} aria-label="CC number for {r.target}" data-testid="midi-cc-input" disabled={!store.editing}
                onchange={(e) => store.setValue(r.path, Number(e.currentTarget.value))} /></label>
            {:else}<span class="num">CC {r.cc}</span>{/if}
            <span class="lbl">{r.target}</span></div>
          {/each}
        </div>
        <p class="note">A CC with value 127 (or any value for the preset buttons) on the pedal's MIDI channel acts on that target.</p>
      </div>
    {/if}
    {#if map.controllers.length}
      <div><h3>Control changes to parameters (controllers)</h3>
        <div class="card">
          {#each map.controllers as c (c.path)}
            {#each c.links as l (l.slot)}
              <div class="row" data-testid="midi-controller"><span class="num">CC {c.cc}</span><span class="lbl">{l.target}</span><span class="val">{l.min}–{l.max}% · {c.label}</span></div>
            {/each}
          {/each}
        </div>
        <p class="note">A CC from 32 to 127 on the pedal's MIDI channel moves each linked parameter between its minimum and maximum.</p>
      </div>
    {/if}
    {#if map.pc.length}
      <div><h3>Program changes the pedal receives (PC)</h3>
        <div class="card grid">
          {#each map.pc as r (r.preset)}
            <div class="cell" data-testid="midi-pc"><span class="lbl">Preset {r.preset}</span><span class="num">PC {r.program}</span></div>
          {/each}
        </div>
        <p class="note">Presets not listed do not answer to a program change.</p>
      </div>
    {/if}
    {#if map.clock}
      <div><h3>MIDI clock</h3><div class="card"><div class="row" data-testid="midi-clock"><span class="lbl">Clock sets</span><span class="val">{map.clock}</span></div></div></div>
    {/if}
    <p class="note" data-testid="midi-note">{store.devMode ? "Development: CC numbers are editable (unlock editing first). The pedal refuses these writes over USB and Bluetooth until they are confirmed." : "Read-only for now: turn on Development features in Settings > About to edit these. Changing them is not confirmed on the pedal yet."} The pedal's tree lists no MIDI output (send) settings.</p>
  </div>
{/if}

<style>
  .wrap { display: contents; }
  h3 { margin: 0 0 6px 14px; font-size: 11px; font-weight: 600; color: var(--muted); }
  .card { background: var(--color-surface); border-radius: var(--radius-group); overflow: hidden; }
  .row { min-height: 44px; padding: 0 14px; display: flex; align-items: center; gap: 12px; border-bottom: 1px solid var(--color-separator); }
  .row:last-child { border-bottom: 0; }
  .num { width: 56px; flex: none; font-variant-numeric: tabular-nums; color: var(--muted); font-size: 13px; }
  .ed { display: flex; align-items: center; gap: 6px; width: 110px; }
  .ed input { width: 56px; min-height: 30px; padding: 0 6px; border: 0; border-radius: var(--radius-control); background: var(--fill); color: inherit; font: inherit; }
  .lbl { flex: 1; } .val { color: var(--muted); }
  .grid { display: grid; grid-template-columns: repeat(3, 1fr); }
  .cell { min-height: 44px; padding: 0 14px; display: flex; align-items: center; gap: 12px; border-bottom: 1px solid var(--color-separator); }
  .note { margin: 6px 14px 0; font-size: 11px; color: var(--color-text-tertiary); }
  @media (max-width: 899px) { .grid { grid-template-columns: repeat(2, 1fr); } }
</style>
