<script lang="ts">
  import { store } from "../lib/store.svelte";
  import { inTauri } from "../lib/api";
  const desktop = inTauri();
</script>

<div class="wrap">
  <div class="card">
    <h1>StompStation Control</h1>
    <p class="dim">Connect your StompStation PRO with a USB cable or over Bluetooth, or explore with the built-in demo.</p>
    {#if store.error}<p class="err" role="alert">{store.error}</p>{/if}
    <div class="row">
      <button class="primary" data-testid="connect-usb" disabled={!desktop || store.status === "connecting"} onclick={() => store.connect("usb")}>
        {store.status === "connecting" ? "Connecting…" : "Connect via USB"}
      </button>
      <button data-testid="connect-ble" disabled={!desktop || store.status === "connecting"} onclick={() => store.connect("ble")}>Connect via Bluetooth</button>
      <button data-testid="connect-demo" disabled={store.status === "connecting"} onclick={() => store.connect("sim")}>Try the demo</button>
    </div>
    {#if !desktop}<p class="dim small">USB and Bluetooth need the desktop app; this browser build only offers the demo.</p>{/if}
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
  .small { font-size: 12px; margin: 6px 0 0; }
</style>
