<script lang="ts">
  import { store } from "../lib/store.svelte";
  import { midiMap } from "../lib/midimap";
  let kind = $state<"pc" | "cc">("pc");
  let channel = $state<number | null>(null);
  let number = $state(0);
  let value = $state(127);
  const map = $derived.by(() => { void store.rev; return store.tree ? midiMap(store.tree) : null; });
  // Start on the channel the pedal listens on (shown 1 to 16).
  const listens = $derived(map?.channel !== null && map?.channel !== undefined && Number.isFinite(Number(map.channel)) ? Number(map.channel) + 1 : 1);
  const ch = $derived(channel ?? listens);
  const clamp = (x: number, lo: number, hi: number) => (Number.isFinite(x) ? Math.min(hi, Math.max(lo, Math.round(x))) : lo);
  const blocked = $derived(!store.editing || store.busy);
  const send = () => store.sendMidi(kind, ch, number, value);
</script>

<div data-testid="midi-test" class="wrap">
  <h3>Send a MIDI test message</h3>
  <div class="card">
    <div class="row">
      <span class="lbl">Message</span>
      <span class="seg" role="group" aria-label="Message type">
        <button type="button" class="pill-btn" class:primary={kind === "pc"} aria-pressed={kind === "pc"} data-testid="midi-kind-pc" onclick={() => (kind = "pc")}>Program change</button>
        <button type="button" class="pill-btn" class:primary={kind === "cc"} aria-pressed={kind === "cc"} data-testid="midi-kind-cc" onclick={() => (kind = "cc")}>Control change</button>
      </span>
    </div>
    <div class="row"><label class="lbl" for="mt-ch">Channel (1–16)</label>
      <input id="mt-ch" type="number" min="1" max="16" value={ch} data-testid="midi-channel" onchange={(e) => { channel = clamp(Number(e.currentTarget.value), 1, 16); e.currentTarget.value = String(channel); }} /></div>
    <div class="row"><label class="lbl" for="mt-num">{kind === "pc" ? "Program (0–127)" : "Controller (0–127)"}</label>
      <input id="mt-num" type="number" min="0" max="127" value={number} data-testid="midi-number" onchange={(e) => { number = clamp(Number(e.currentTarget.value), 0, 127); e.currentTarget.value = String(number); }} /></div>
    {#if kind === "cc"}
      <div class="row"><label class="lbl" for="mt-val">Value (0–127)</label>
        <input id="mt-val" type="number" min="0" max="127" value={value} data-testid="midi-value" onchange={(e) => { value = clamp(Number(e.currentTarget.value), 0, 127); e.currentTarget.value = String(value); }} /></div>
    {/if}
    <div class="row"><span class="lbl"></span><button type="button" class="pill-btn primary" disabled={blocked} data-testid="midi-send" onclick={send}>Send</button></div>
  </div>
  <p class="note" data-testid="midi-test-note">{store.editing ? "" : "Turn on editing to send. "}Simulator only for now: a real pedal takes MIDI on its own input (USB or Bluetooth MIDI), which this app cannot send to yet, so it is refused on a real connection. The pedal answers on channel {listens}.</p>
  {#if store.midiLog.length}
    <h3>Sent</h3>
    <div class="card" data-testid="midi-log">
      {#each store.midiLog as m, i (i)}
        <div class="row log" data-testid="midi-log-row"><span class="lbl">{m.sent}</span><span class="val">{m.note}</span></div>
      {/each}
    </div>
  {/if}
</div>

<style>
  .wrap { display: contents; }
  h3 { margin: 0 0 6px 14px; font-size: 11px; font-weight: 600; color: var(--muted); }
  .card { background: var(--color-surface); border-radius: var(--radius-group); overflow: hidden; }
  .row { min-height: 44px; padding: 0 14px; display: flex; align-items: center; gap: 12px; border-bottom: 1px solid var(--color-separator); }
  .row:last-child { border-bottom: 0; }
  .lbl { flex: 1; } .val { color: var(--muted); font-size: 13px; text-align: right; }
  .seg { display: flex; gap: 6px; }
  input { width: 72px; min-height: 36px; padding: 0 8px; border: 0; border-radius: var(--radius-control); background: var(--fill); color: inherit; font: inherit; text-align: right; }
  .log { min-height: 40px; }
  .note { margin: 6px 14px 0; font-size: 11px; color: var(--color-text-tertiary); }
</style>
