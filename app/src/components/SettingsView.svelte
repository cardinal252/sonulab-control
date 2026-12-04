<script lang="ts">
  import { store } from "../lib/store.svelte";
  import { SECTION_LABELS, maskId, settingsSections, type SettingsGroup } from "../lib/settings";
  import type { Node } from "../lib/model";
  import SettingsRow from "./SettingsRow.svelte";
  import EditToggle from "./EditToggle.svelte";
  import Segmented from "./Segmented.svelte";

  const sections = $derived(store.tree ? settingsSections(store.tree) : []);
  const section = $derived(sections[store.settingsSection] ?? sections[0]);
  const sys = (n: string) => { void store.rev; return String(store.tree?.get(`root\\sys\\${n}`)?.value ?? "–"); };
  const deviceId = $derived.by(() => { void store.rev; return maskId(store.tree?.get("root\\sys\\_id")?.value); });

  let pending = $state<{ node: Node; danger: boolean } | null>(null);
  let typed = $state("");
  const ask = (node: Node, danger: boolean) => {
    if (!store.requireEditing("run device actions")) return;
    typed = "";
    pending = { node, danger };
  };
  const confirm = () => {
    if (!pending || (pending.danger && typed.trim().toUpperCase() !== "RESET")) return;
    const p = pending;
    pending = null;
    store.runAction(p.node.path);
  };
  function key(e: KeyboardEvent) { if (e.key === "Escape") { e.preventDefault(); pending = null; } }
  const label = (_g: SettingsGroup, n: Node) => `${n.desc}…`;
</script>

<div class="settings" data-testid="settings">
  <header>
    <div class="side"></div>
    <div class="ttl">Settings</div>
    <div class="side end"><EditToggle /><button type="button" class="pill-btn primary" data-testid="settings-done" onclick={() => store.closeSettings()}>Done</button></div>
  </header>
  <div class="body">
    <nav aria-label="Settings sections">
      {#each SECTION_LABELS as l, i (l)}
        <button type="button" class:cur={store.settingsSection === i} aria-current={store.settingsSection === i ? "true" : undefined} onclick={() => (store.settingsSection = i)}>{l}</button>
      {/each}
    </nav>
    <main>
      <h1 data-testid="settings-title">{SECTION_LABELS[store.settingsSection]}</h1>
      <div class="col">
        {#each section?.groups ?? [] as g (g.title)}
          <div>
            <h3>{g.title}</h3>
            <div class="card">
              {#each g.nodes as n (n.path)}
                {#if g.kind === "rows"}<SettingsRow node={n} />
                {:else}
                  <div class="act"><button type="button" class:danger={g.kind === "danger"} data-testid={g.kind === "danger" ? "danger-action" : "action"} onclick={() => ask(n, g.kind === "danger")}>{label(g, n)}</button></div>
                {/if}
              {/each}
            </div>
            {#if g.note}<p class="note">{g.note}</p>{/if}
          </div>
        {/each}

        {#if store.settingsSection === 5}
          <div><h3>Connection</h3><div class="card">
            <div class="row"><span class="lbl">Connected via</span><span class="val">{store.source === "usb" ? "USB" : store.source === "ble" ? "Bluetooth" : "Demo (simulator)"}</span></div>
            <div class="row"><span class="lbl">Name</span><span class="val">{sys("_name")}</span></div>
            <div class="row"><span class="lbl">Architecture</span><span class="val">{sys("_arch")}</span></div>
            <div class="row"><span class="lbl">Author</span><span class="val">{sys("_author")}</span></div>
          </div></div>
        {:else if store.settingsSection === 6}
          <div><h3>Defaults</h3><div class="card">
            <div class="row"><span class="lbl">Parameter controls</span>
              <div class="seg"><Segmented options={["Sliders", "Dials"]} value={store.controlStyle === "dials" ? "Dials" : "Sliders"} label="Default control style"
                onpick={(o) => store.setControlStyle(o === "Dials" ? "dials" : "sliders")} /></div></div>
            <div class="row"><span class="lbl">Appearance</span><span class="val" data-testid="appearance">Dark</span></div>
          </div><p class="note">These are kept on this computer only; nothing is sent to the pedal.</p></div>
        {:else if store.settingsSection === 7}
          <div><h3>About</h3><div class="card" data-testid="about">
            <div class="row"><span class="lbl">Device</span><span class="val">{sys("_name")}</span></div>
            <div class="row"><span class="lbl">Firmware</span><span class="val">{sys("_ver")}</span></div>
            <div class="row"><span class="lbl">Device ID</span><span class="val" data-testid="device-id">{deviceId}</span></div>
          </div></div>
        {/if}
      </div>
    </main>
  </div>

  {#if pending}
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div class="scrim" onkeydown={key}>
      <div class="dlg" role="alertdialog" aria-modal="true" aria-labelledby="sc-t" data-testid="action-confirm">
        <div id="sc-t" class="t">{pending.node.desc}?</div>
        <div class="b">
          {#if pending.danger}
            This erases every preset and setting on the pedal and cannot be undone. Type RESET to confirm.
            <input aria-label="Type RESET to confirm" data-testid="reset-input" bind:value={typed} autocomplete="off" />
          {:else}
            This changes the signal chain of the current preset. Saved presets stay as they are until you save.
          {/if}
        </div>
        <div class="btns">
          <button type="button" class="bt" class:primary={!pending.danger} class:red={pending.danger} data-testid="action-confirm-ok"
            disabled={pending.danger && typed.trim().toUpperCase() !== "RESET"} onclick={confirm}>{pending.node.desc}</button>
          <button type="button" class="bt" data-testid="action-confirm-cancel" onclick={() => (pending = null)}>Cancel</button>
        </div>
      </div>
    </div>
  {/if}
</div>

<style>
  .settings { height: 100%; display: flex; flex-direction: column; position: relative; background: var(--color-bg); }
  header { flex: none; height: var(--size-toolbar); display: flex; align-items: center; padding: 0 16px; background: var(--color-toolbar); border-bottom: 1px solid var(--color-black); }
  .side { width: 240px; } .side.end { display: flex; justify-content: flex-end; }
  .ttl { flex: 1; text-align: center; font-size: 15px; font-weight: 600; }
  .body { flex: 1; display: flex; min-height: 0; }
  nav { width: 240px; flex: none; background: var(--color-sidebar); border-right: 1px solid var(--color-black); padding: 12px 8px; overflow: auto; }
  nav button { width: 100%; min-height: var(--size-touch); display: flex; align-items: center; padding: 0 12px; border-radius: var(--radius-control); text-align: left; font-size: 14px; }
  nav button.cur { background: var(--color-accent); color: var(--color-white); }
  main { flex: 1; min-width: 0; padding: 28px 40px; overflow: auto; display: flex; flex-direction: column; gap: 22px; }
  h1 { margin: 0; font-size: 28px; font-weight: 700; letter-spacing: -0.02em; }
  .col { max-width: 700px; display: flex; flex-direction: column; gap: 22px; }
  h3 { margin: 0 0 6px 14px; font-size: 11px; font-weight: 600; color: var(--muted); }
  .card { background: var(--color-surface); border-radius: var(--radius-group); overflow: hidden; }
  .act { min-height: 52px; padding: 0 14px; display: flex; align-items: center; border-bottom: 1px solid var(--color-separator); }
  .act:last-child { border-bottom: 0; }
  .act button { flex: 1; min-height: var(--size-touch); text-align: left; color: var(--color-accent); }
  .act button.danger { color: var(--color-danger); }
  .note { margin: 6px 14px 0; font-size: 11px; color: var(--color-text-tertiary); }
  .row { min-height: 52px; padding: 0 14px; display: flex; align-items: center; gap: 12px; border-bottom: 1px solid var(--color-separator); }
  .row:last-child { border-bottom: 0; }
  .lbl { flex: 1; } .val { color: var(--muted); } .seg { width: 150px; display: flex; }
  .scrim { position: absolute; inset: 0; background: rgba(0, 0, 0, 0.5); z-index: 20; display: grid; place-items: center; }
  .dlg { width: min(400px, 92vw); padding: 22px 22px 16px; border-radius: 14px; background: var(--color-surface); border: 1px solid var(--color-track); box-shadow: 0 20px 60px rgba(0, 0, 0, 0.65); }
  .t { font-size: 17px; font-weight: 600; } .b { margin-top: 8px; color: var(--muted); line-height: 1.4; }
  input { display: block; width: 100%; margin-top: 10px; height: var(--size-touch); padding: 0 12px; border-radius: var(--radius-control); border: 1px solid var(--color-track); background: var(--fill); color: var(--color-text); font: inherit; }
  .btns { margin-top: 18px; display: flex; flex-direction: column; gap: 8px; }
  .bt { height: var(--size-touch); border-radius: 10px; background: var(--fill); font-size: 15px; }
  .bt.primary { background: var(--color-accent); color: var(--color-white); font-weight: 600; }
  .bt.red { color: var(--color-danger); } .bt:disabled { opacity: 0.45; }
  @media (max-width: 899px) { nav { width: 150px; } .side { width: 80px; } main { padding: 20px 16px; } }
</style>
