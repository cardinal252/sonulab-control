<script lang="ts">
  import { clearDiagnostics, diagnosticsReport, inTauri, saveTextFile, setDiagnostics } from "../lib/api";
  import { loadDiagnostics, saveDiagnostics } from "../lib/prefs";
  import Switch from "./Switch.svelte";

  let on = $state(loadDiagnostics());
  let note = $state("");

  async function toggle(next: boolean) {
    note = "";
    try {
      await setDiagnostics(next);
      on = next;
      saveDiagnostics(next);
    } catch (e) { note = `Could not change diagnostics: ${e instanceof Error ? e.message : e}`; }
  }
  async function copy() {
    try { await navigator.clipboard.writeText(await diagnosticsReport()); note = "Copied. Paste it into your message."; }
    catch { note = "Could not copy. Use Save instead."; }
  }
  async function save() {
    try {
      const where = await saveTextFile("stompstation-diagnostics.txt", await diagnosticsReport());
      note = where ? `Saved to ${where}` : "";
    } catch (e) { note = `Could not save: ${e instanceof Error ? e.message : e}`; }
  }
  async function clear() { await clearDiagnostics(); note = "Cleared."; }
</script>

{#if inTauri()}
  <div class="diag" data-testid="diagnostics">
    <div class="line">
      <span class="lbl">Diagnostics</span>
      <Switch {on} label="Diagnostics" testid="diag-switch" onchange={toggle} />
    </div>
    <p class="dim small">Records what the app and the pedal say while you connect and use it, in memory on this device. Turn it on, try to connect, then Copy or Save and send it to us. It never records the licence, passwords, Wi-Fi details or the device ID.</p>
    {#if on}
      <div class="btns">
        <button type="button" data-testid="diag-copy" onclick={copy}>Copy log</button>
        <button type="button" data-testid="diag-save" onclick={save}>Save log</button>
        <button type="button" data-testid="diag-clear" onclick={clear}>Clear</button>
      </div>
    {/if}
    {#if note}<p class="dim small" role="status" data-testid="diag-note">{note}</p>{/if}
  </div>
{/if}

<style>
  .diag { margin: 8px 0 0; }
  .line { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
  .lbl { font-size: 14px; }
  .btns { display: flex; gap: 10px; flex-wrap: wrap; margin: 8px 0; }
  button { min-height: var(--size-touch); padding: 0 18px; border-radius: var(--radius-control); background: var(--fill); }
  .small { font-size: 12px; margin: 6px 0 0; }
</style>
