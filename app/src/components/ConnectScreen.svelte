<script lang="ts">
  import { store } from "../lib/store.svelte";
  import { inTauri } from "../lib/api";
  const desktop = inTauri();
  let address = $state("");
  const busy = $derived(store.status === "connecting");
  const via = (k: string) => busy && store.connectingSource === k;
  const WHAT: Record<string, string> = { usb: "over USB", ble: "over Bluetooth", wifi: "over Wi-Fi", sim: "to the demo" };
  // After a few seconds say what to check, so a slow Bluetooth scan doesn't look like a hang.
  let slow = $state(false);
  $effect(() => {
    slow = false;
    if (!busy) return;
    const t = setTimeout(() => (slow = true), 6000);
    return () => clearTimeout(t);
  });
</script>

{#snippet spin()}<span class="spin" aria-hidden="true"></span>{/snippet}

<div class="wrap">
  <div class="card">
    <h1>StompStation Control</h1>
    <p class="dim">Connect your StompStation PRO with a USB cable, over Bluetooth or over Wi-Fi, or explore with the built-in demo.</p>
    {#if store.error}<p class="err" role="alert">{store.error}</p>{/if}
    <div class="row">
      <button class="primary" data-testid="connect-usb" disabled={!desktop || busy} aria-busy={via("usb")} onclick={() => store.connect("usb")}>
        {#if via("usb")}{@render spin()}Connecting…{:else}Connect via USB{/if}
      </button>
      <button data-testid="connect-ble" disabled={!desktop || busy} aria-busy={via("ble")} onclick={() => store.connect("ble")}>
        {#if via("ble")}{@render spin()}Connecting…{:else}Connect via Bluetooth{/if}
      </button>
      <button data-testid="connect-wifi" disabled={!desktop || busy} aria-busy={via("wifi")} onclick={() => store.connect("wifi", address)}>
        {#if via("wifi")}{@render spin()}Connecting…{:else}Connect via Wi-Fi{/if}
      </button>
      <button data-testid="connect-demo" disabled={busy} aria-busy={via("sim")} onclick={() => store.connect("sim")}>
        {#if via("sim")}{@render spin()}Connecting…{:else}Try the demo{/if}
      </button>
    </div>
    <p class="dim small status" role="status" data-testid="connect-status">
      {#if busy}Connecting {WHAT[store.connectingSource ?? "usb"]}… {slow ? "Still looking: check the pedal is on and not connected to another app. This can take up to 30 seconds." : "This can take a few seconds."}{/if}
    </p>
    <label class="addr">
      <span class="dim small">Wi-Fi address (optional; leave empty to find the pedal on this network)</span>
      <input data-testid="wifi-address" type="text" inputmode="url" autocapitalize="off" autocomplete="off" spellcheck="false" placeholder="192.168.1.20:5555" bind:value={address} disabled={!desktop || busy} />
    </label>
    {#if !desktop}<p class="dim small">USB, Bluetooth and Wi-Fi need the desktop app; this browser build only offers the demo.</p>{/if}
    <p class="dim small">Quit VoidX-Control first — only one app can talk to the pedal at a time. After a disconnect the pedal can take up to 30 seconds to be found again.</p>
  </div>
</div>

<style>
  .wrap { height: 100%; display: grid; place-items: center; padding: 24px; }
  .card { max-width: 440px; background: var(--color-surface); border-radius: var(--radius-group); padding: 28px; }
  h1 { margin: 0 0 8px; font-size: 22px; }
  .row { display: flex; gap: 10px; margin: 20px 0 12px; flex-wrap: wrap; }
  button { min-height: var(--size-touch); padding: 0 18px; border-radius: var(--radius-control); background: var(--fill); }
  button.primary { background: var(--color-accent); color: var(--color-white); font-weight: 600; }
  button:disabled { opacity: 0.45; cursor: not-allowed; }
  .err { color: var(--color-danger); background: var(--fill); padding: 10px 12px; border-radius: var(--radius-control); }
  .addr { display: grid; gap: 4px; margin: 4px 0 8px; }
  input { min-height: var(--size-touch); padding: 0 12px; border-radius: var(--radius-control); background: var(--fill); color: inherit; border: 1px solid transparent; }
  input:focus-visible { outline: 2px solid var(--color-accent); }
  .small { font-size: 12px; margin: 6px 0 0; }
  .status { min-height: 1.4em; }
  button { display: inline-flex; align-items: center; justify-content: center; gap: 8px; }
  .spin { width: 14px; height: 14px; border-radius: 50%; border: 2px solid currentColor; border-right-color: transparent; animation: spin 0.8s linear infinite; }
  @keyframes spin { to { transform: rotate(360deg); } }
  @media (prefers-reduced-motion: reduce) { .spin { animation-duration: 2.4s; } }
</style>
