<script lang="ts">
  import { onMount } from "svelte";
  import { store } from "../lib/store.svelte";
  import { bridgePorts, inTauri } from "../lib/api";
  import { bridgeTargets } from "../lib/midimap";
  import { TRANSFER_MAX_BYTES } from "../lib/transfer";
  const desktop = inTauri();
  let ports = $state<string[]>([]);
  let portError = $state("");
  const targets = $derived.by(() => { void store.rev; return store.tree ? bridgeTargets(store.tree) : []; });
  const label = (p: string) => targets.find((t) => t.path === p)?.label ?? p;
  async function refreshPorts() {
    try { ports = await bridgePorts(); portError = ""; } catch (e) { portError = e instanceof Error ? e.message : String(e); }
  }
  const listening = $derived(ports.filter((p) => !store.bridgeOff.includes(p)).length);
  onMount(() => { if (desktop) void refreshPorts(); });
  const set = (i: number, patch: Partial<(typeof store.bridgeRules)[number]>) => store.setBridgeRules(store.bridgeRules.map((r, k) => (k === i ? { ...r, ...patch } : r)));
  const add = () => store.setBridgeRules([...store.bridgeRules, { channel: null, cc: 1, target: "", min: 0, max: 100 }]);
  let fileInput = $state<HTMLInputElement>();
  let fileError = $state("");
  async function readRules(e: Event & { currentTarget: HTMLInputElement }) {
    const f = e.currentTarget.files?.[0];
    e.currentTarget.value = "";
    fileError = "";
    if (!f) return;
    try {
      if (f.size > TRANSFER_MAX_BYTES) throw new Error("That file is too large.");
      await store.importBridgeRules(await f.text());
    } catch (err) { fileError = err instanceof Error ? err.message : String(err); }
  }
  async function exportRules() {
    fileError = "";
    try { await store.exportBridgeRules(); } catch (err) { fileError = err instanceof Error ? err.message : String(err); }
  }
  const remove = (i: number) => store.setBridgeRules(store.bridgeRules.filter((_, k) => k !== i));
</script>

<div data-testid="midi-bridge" class="wrap">
  <h3>MIDI bridge (live)</h3>
  {#if !desktop}
    <div class="card"><div class="row"><span class="grow">Only in the desktop and iPad apps: it listens on a MIDI port of this device.</span></div></div>
  {:else}
    <div class="card">
      <div class="row">
        <span class="grow">{ports.length ? "Listen on these MIDI inputs:" : "No MIDI input found"}</span>
        <button type="button" data-testid="bridge-rescan" disabled={store.bridgeOn} onclick={refreshPorts}>Rescan</button>
        {#if store.bridgeOn}
          <button type="button" data-testid="bridge-toggle" onclick={() => store.stopBridge()}>Stop</button>
        {:else}
          <button type="button" data-testid="bridge-toggle" disabled={!listening || !store.tree} onclick={() => store.startBridge()}>Start</button>
        {/if}
      </div>
      {#each ports as p, i (i)}
        <div class="row" data-testid="bridge-port-row">
          <label class="ed grow"><input type="checkbox" class="chk" data-testid="bridge-port" aria-label={`Listen on ${p}`} disabled={store.bridgeOn} checked={!store.bridgeOff.includes(p)}
            onchange={(e) => store.setBridgePortOn(p, e.currentTarget.checked)} />{p}</label>
        </div>
      {/each}
      {#each store.bridgeRules as r, i (i)}
        <div class="row" data-testid="bridge-rule">
          <label class="num ed">Ch <input type="number" min="1" max="16" aria-label="Channel (empty for any)" value={r.channel ?? ""} placeholder="any"
            onchange={(e) => set(i, { channel: e.currentTarget.value === "" ? null : Number(e.currentTarget.value) })} /></label>
          <label class="num ed">CC <input type="number" min="0" max="127" aria-label="CC number" data-testid="bridge-cc" value={r.cc} onchange={(e) => set(i, { cc: Number(e.currentTarget.value) })} /></label>
          <button type="button" data-testid="bridge-learn" disabled={!store.bridgeOn} onclick={() => (store.bridgeLearn = store.bridgeLearn === i ? null : i)}>{store.bridgeLearn === i ? "Listening…" : "Learn"}</button>
          <select aria-label="Parameter" data-testid="bridge-target" value={r.target} onchange={(e) => set(i, { target: e.currentTarget.value })}>
            <option value="">Choose a parameter</option>
            {#if r.target && !targets.some((t) => t.path === r.target)}<option value={r.target}>{label(r.target)}</option>{/if}
            {#each targets as p (p.path)}<option value={p.path}>{p.label}</option>{/each}
          </select>
          <label class="num ed"><input type="number" min="0" max="100" aria-label="Minimum percent" value={r.min} onchange={(e) => set(i, { min: Number(e.currentTarget.value) })} />–<input type="number" min="0" max="100" aria-label="Maximum percent" value={r.max} onchange={(e) => set(i, { max: Number(e.currentTarget.value) })} />%</label>
          <button type="button" aria-label="Remove rule" onclick={() => remove(i)}>✕</button>
        </div>
      {/each}
      <div class="row"><button type="button" data-testid="bridge-add" onclick={add}>Add a rule</button><button type="button" data-testid="bridge-export" disabled={!store.bridgeRules.length} onclick={exportRules}>Export rules…</button>
        <button type="button" data-testid="bridge-import" onclick={() => fileInput?.click()}>Import rules…</button>
        <input bind:this={fileInput} type="file" accept=".json,application/json" hidden data-testid="bridge-file" onchange={readRules} /><span class="grow"></span>
        {#if store.bridgeSeen}<span class="num" data-testid="bridge-seen">Last: ch {store.bridgeSeen.channel} CC {store.bridgeSeen.cc} = {store.bridgeSeen.value}</span>{/if}</div>
    </div>
    {#if store.bridgeError || portError || fileError}<p class="note err" data-testid="bridge-error">{fileError || store.bridgeError || portError}</p>{/if}
    <p class="note" data-testid="bridge-note">While this runs, a CC on any ticked port moves its parameter in real time, with no limit of three. Nothing is saved to the pedal and the preset is not marked as changed: choose the preset again (or another) and what is stored comes back. It only works while this app is open and connected. Controllers are told apart by their MIDI channel, so give each its own channel (or chain them on one port): two controllers on the same channel and CC cannot be separated. Ports plugged in after Start are picked up at the next Start. Mapping a CC to a block's on/off turns it on at half or more. Export saves the rules (not the port) as a file; import on another device adds them after the ones there.</p>
  {/if}
</div>

<style>
  .wrap { display: contents; }
  h3 { margin: 0 0 6px 14px; font-size: 11px; font-weight: 600; color: var(--muted); }
  .card { background: var(--color-surface); border-radius: var(--radius-group); overflow: hidden; }
  .row { min-height: 44px; padding: 4px 14px; display: flex; align-items: center; gap: 12px; flex-wrap: wrap; border-bottom: 1px solid var(--color-separator); }
  .row:last-child { border-bottom: 0; }
  .num { flex: none; color: var(--muted); font-size: 13px; }
  .ed { display: flex; align-items: center; gap: 6px; }
  .grow { flex: 1; }
  .chk { width: auto; min-height: 0; }
  input { width: 56px; min-height: 30px; padding: 0 6px; border: 0; border-radius: var(--radius-control); background: var(--fill); color: inherit; font: inherit; }
  select { flex: 1; min-width: 0; min-height: 36px; padding: 0 8px; border: 0; border-radius: var(--radius-control); background: var(--fill); color: inherit; font: inherit; }
  button { min-height: 36px; padding: 0 14px; border: 0; border-radius: var(--radius-control); background: var(--fill); color: inherit; font: inherit; }
  button:disabled { opacity: 0.5; }
  .note { margin: 6px 14px 0; font-size: 11px; color: var(--color-text-tertiary); }
  .err { color: var(--color-danger, #d33); }
</style>
