<script lang="ts">
  import { onMount } from "svelte";
  import { store } from "../lib/store.svelte";
  import Diagnostics from "./Diagnostics.svelte";
  import { fastest } from "../lib/transports";
  import { availableSources, bluetoothDefault, inTauri, scan, type Discovered } from "../lib/api";
  const desktop = inTauri();
  let address = $state("");
  const busy = $derived(store.status === "connecting");
  const via = (k: string) => busy && store.connectingSource === k;
  const WHAT: Record<string, string> = { usb: "over USB", ble: "over Bluetooth", wifi: "over Wi-Fi", sim: "to the demo" };
  // After a few seconds say what to check, so a slow Bluetooth connection doesn't look like a hang.
  let slow = $state(false);
  // A clock for "no reply for a while", only ticking while connecting.
  let now = $state(Date.now());
  $effect(() => {
    if (!busy) return;
    now = Date.now();
    const t = setInterval(() => (now = Date.now()), 1000);
    return () => clearInterval(t);
  });
  const quiet = $derived(busy && store.connectStage !== "" && now - store.connectHeard > 5000);
  const received = $derived(store.connectBytes >= 2048 ? `${Math.round(store.connectBytes / 1024)} KB received` : "");
  $effect(() => {
    slow = false;
    if (!busy) return;
    const t = setTimeout(() => (slow = true), 6000);
    return () => clearTimeout(t);
  });

  // Look for pedals when the app opens and on request; connecting pauses the search.
  let found = $state<Discovered[]>([]);
  let scanning = $state(false);
  let scanned = $state(false);
  let withBluetooth = $state(false);
  async function rescan(bluetooth = withBluetooth, force = false) {
    if (scanning || (busy && !force)) return;
    scanning = true;
    withBluetooth = bluetooth;
    try { found = await scan(bluetooth); } catch { found = []; }
    scanned = true;
    scanning = false;
  }
  let sources = $state<string[]>(["usb", "ble", "wifi", "sim"]);
  onMount(() => {
    void availableSources().then((s) => (sources = s));
    if (busy) return;
    scanning = true; // show "Looking…" at once, while the build says whether to include Bluetooth
    let gone = false;
    void bluetoothDefault().then((b) => { scanning = false; if (!gone) return rescan(b === true, true); });
    return () => { gone = true; };
  });

  /** How a found pedal is reached, in words: "USB cable", "Bluetooth", "Wi-Fi 192.168.1.20:5555". */
  const how = (d: Discovered) => d.source === "usb" ? "USB cable" : d.source === "wifi" ? `Wi-Fi ${d.address ?? ""}`.trim() : "Bluetooth";
  const key = (d: Discovered) => `${d.source}:${d.address ?? d.name}`;
  const quickest = $derived(fastest(found));
  const connecting = (d: Discovered) => via(d.source);
</script>

{#snippet spin()}<span class="spin" aria-hidden="true"></span>{/snippet}

<div class="wrap">
  <div class="card">
    <h1>StompStation Control</h1>
    {#if store.error}<p class="err" role="alert">{store.error}</p>{/if}

    {#if desktop}
      <div class="head">
        <h2>{scanning ? "Looking for your StompStation…" : found.length ? "Found" : "Nothing found yet"}</h2>
        <button class="pill-btn" data-testid="rescan" disabled={scanning || busy} onclick={() => rescan()}>{#if scanning}{@render spin()}{/if}Rescan</button>
      </div>
      {#if found.length}
        <ul class="list" data-testid="found-list">
          {#each found as d (key(d))}
            <li>
              <span class="nm"><strong>{d.name}</strong><span class="dim small">{how(d)}{#if found.length > 1 && d === quickest} · fastest{/if}</span></span>
              <button class:primary={found.length < 2 || d === quickest} data-testid="connect-found" data-source={d.source} disabled={busy} aria-busy={connecting(d)} onclick={() => store.connect(d.source, d.address ?? undefined)}>
                {#if connecting(d)}{@render spin()}Connecting…{:else}Connect{/if}
              </button>
            </li>
          {/each}
        </ul>
      {:else if scanned && !scanning}
        <p class="dim" data-testid="found-empty">No StompStation found over USB or Wi-Fi{withBluetooth ? " or Bluetooth" : ""}. Check it is on and, for USB, that VoidX-Control is closed. After a disconnect the pedal can take up to 30 seconds to be found again.</p>
      {/if}
      {#if !withBluetooth}
        <button class="pill-btn wide" data-testid="scan-bluetooth" disabled={scanning || busy} onclick={() => rescan(true)}>Also look over Bluetooth</button>
      {/if}
    {:else}
      <p class="dim">USB, Bluetooth and Wi-Fi need the desktop app; this browser build only offers the demo.</p>
    {/if}

    <p class="dim small status" role="status" data-testid="connect-status">
      {#if busy && store.connectStage}
        <span data-testid="connect-stage">{store.connectStage}…{#if received} <span class="rx">{received}</span>{/if}</span>
        {#if quiet && store.connectBytes > 0}<span data-testid="connect-quiet">Nothing has arrived for a few seconds; still waiting.</span>
        {:else if slow && store.connectBytes === 0}Still looking: check the pedal is on and not connected to another app. This can take up to 30 seconds.{/if}
      {:else if busy}Connecting {WHAT[store.connectingSource ?? "usb"]}… {slow ? "Still looking: check the pedal is on and not connected to another app. This can take up to 30 seconds." : "This can take a few seconds."}{/if}
    </p>

    <details class="more" open={!desktop}>
      <summary>Other ways to connect</summary>
      <div class="row">
        {#if sources.includes("usb")}<button class="primary" data-testid="connect-usb" disabled={!desktop || busy} aria-busy={via("usb")} onclick={() => store.connect("usb")}>
          {#if via("usb") && !found.some((d) => d.source === "usb")}{@render spin()}Connecting…{:else}Connect via USB{/if}
        </button>{/if}
        {#if sources.includes("ble")}<button data-testid="connect-ble" disabled={!desktop || busy} aria-busy={via("ble")} onclick={() => store.connect("ble")}>
          {#if via("ble") && !found.some((d) => d.source === "ble")}{@render spin()}Connecting…{:else}Connect via Bluetooth{/if}
        </button>{/if}
        <button data-testid="connect-wifi" disabled={!desktop || busy} aria-busy={via("wifi")} onclick={() => store.connect("wifi", address)}>
          {#if via("wifi") && !found.some((d) => d.source === "wifi")}{@render spin()}Connecting…{:else}Connect via Wi-Fi{/if}
        </button>
        <button data-testid="connect-demo" disabled={busy} aria-busy={via("sim")} onclick={() => store.connect("sim")}>
          {#if via("sim")}{@render spin()}Connecting…{:else}Try the demo{/if}
        </button>
      </div>
      <label class="addr">
        <span class="dim small">Wi-Fi address (optional; leave empty to find the pedal on this network)</span>
        <input data-testid="wifi-address" type="text" inputmode="url" autocapitalize="off" autocomplete="off" spellcheck="false" placeholder="192.168.1.20:5555" bind:value={address} disabled={!desktop || busy} />
      </label>
    </details>
    <details class="more">
      <summary>Having trouble connecting?</summary>
      <Diagnostics />
    </details>
    <p class="dim small">Quit VoidX-Control first — only one app can talk to the pedal at a time.</p>
  </div>
</div>

<style>
  .wrap { height: 100%; display: grid; place-items: center; padding: 24px; }
  .card { width: min(480px, 100%); background: var(--color-surface); border-radius: var(--radius-group); padding: 28px; }
  h1 { margin: 0 0 12px; font-size: 22px; }
  h2 { margin: 0; font-size: 15px; font-weight: 600; }
  .head { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin: 8px 0; min-height: 36px; }
  .list { list-style: none; margin: 0 0 8px; padding: 0; display: grid; gap: 8px; }
  .list li { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 10px 12px; border-radius: var(--radius-control); background: var(--fill); }
  .nm { display: flex; flex-direction: column; min-width: 0; }
  .row { display: flex; gap: 10px; margin: 12px 0; flex-wrap: wrap; }
  .more { margin: 12px 0 4px; }
  .more summary { cursor: pointer; font-size: 13px; color: var(--muted); min-height: 32px; display: flex; align-items: center; }
  button { min-height: var(--size-touch); padding: 0 18px; border-radius: var(--radius-control); background: var(--fill); }
  button.pill-btn { min-height: 32px; padding: 0 14px; }
  button.wide { margin-top: 4px; }
  button.primary { background: var(--color-accent); color: var(--color-white); font-weight: 600; }
  .list button.primary { min-width: 120px; }
  button:disabled { opacity: 0.45; cursor: not-allowed; }
  .err { color: var(--color-danger); background: var(--fill); padding: 10px 12px; border-radius: var(--radius-control); }
  .addr { display: grid; gap: 4px; margin: 4px 0 8px; }
  input { min-height: var(--size-touch); padding: 0 12px; border-radius: var(--radius-control); background: var(--fill); color: inherit; border: 1px solid transparent; }
  input:focus-visible { outline: 2px solid var(--color-accent); }
  .small { font-size: 12px; margin: 6px 0 0; }
  .status { min-height: 1.4em; }
  .rx { font-variant-numeric: tabular-nums; }
  button { display: inline-flex; align-items: center; justify-content: center; gap: 8px; }
  .spin { width: 14px; height: 14px; border-radius: 50%; border: 2px solid currentColor; border-right-color: transparent; animation: spin 0.8s linear infinite; }
  @keyframes spin { to { transform: rotate(360deg); } }
  @media (prefers-reduced-motion: reduce) { .spin { animation-duration: 2.4s; } }
</style>
