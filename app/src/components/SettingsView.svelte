<script lang="ts">
  import { store } from "../lib/store.svelte";
  import { sourceLabel } from "../lib/api";
  import Diagnostics from "./Diagnostics.svelte";
  import { SECTION_LABELS, maskId, settingsSections, type SettingsGroup } from "../lib/settings";
  import type { Node } from "../lib/model";
  import SettingsRow from "./SettingsRow.svelte";
  import MidiMap from "./MidiMap.svelte";
  import KnobAssign from "./KnobAssign.svelte";
  import ControllerAssign from "./ControllerAssign.svelte";
  import MidiBridge from "./MidiBridge.svelte";
  import MidiTest from "./MidiTest.svelte";
  import WifiCard from "./WifiCard.svelte";
  import PortableBackup from "./PortableBackup.svelte";
  import { models } from "../lib/models.svelte";
  import { librarySheet } from "../lib/librarysheet.svelte";
  import Switch from "./Switch.svelte";
  import EditToggle from "./EditToggle.svelte";
  import { onMount } from "svelte";
  import { ACCENTS, THEMES, type Theme } from "../lib/prefs";
  import Segmented from "./Segmented.svelte";
  import { updates } from "../lib/updates.svelte";
  import { inTauri } from "../lib/api";
  import { i18n, t, nativeName, LOCALES, type LocaleChoice } from "../lib/i18n.svelte";

  const sections = $derived(store.tree ? settingsSections(store.tree) : []);
  const section = $derived(sections[store.settingsSection] ?? sections[0]);
  const sys = (n: string) => { void store.rev; return String(store.tree?.get(`root\\sys\\${n}`)?.value ?? "–"); };
  const deviceId = $derived.by(() => { void store.rev; return maskId(store.tree?.get("root\\sys\\_id")?.value); });

  // "Match system" follows the OS live (the page itself does so through CSS; this is for the preview).
  let osLight = $state(typeof matchMedia === "function" ? matchMedia("(prefers-color-scheme: light)").matches : false);
  onMount(() => {
    if (typeof matchMedia !== "function") return;
    const mq = matchMedia("(prefers-color-scheme: light)");
    const on = () => (osLight = mq.matches);
    mq.addEventListener?.("change", on);
    return () => mq.removeEventListener?.("change", on);
  });
  const THEME_LABEL: Record<Theme, string> = { dark: "Dark", light: "Light", system: "Match system" };
  const previewTheme = $derived(store.theme === "system" ? (osLight ? "light" : "dark") : store.theme);
  const customOn = $derived(!ACCENTS.some((a) => a.hex.toLowerCase() === store.accent.toLowerCase()));
  const PV_TILES = [["Gate", false, false], ["Comp", true, false], ["Drive", true, false], ["Amp", true, true], ["Chorus", true, false]] as const;
  const PV_ROWS = [["Rate", 30], ["Depth", 55], ["Mix", 20]] as const;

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
        {#if l !== "Chain" || store.unconfirmedUi}
        <button type="button" class:cur={store.settingsSection === i} aria-current={store.settingsSection === i ? "true" : undefined} onclick={() => (store.settingsSection = i)}>{l}</button>
        {/if}
      {/each}
      <button type="button" data-testid="nav-models" onclick={() => models.show("library")}>Models and IRs…</button>
    </nav>
    <main>
      <h1 data-testid="settings-title">{SECTION_LABELS[store.settingsSection]}</h1>
      <div class="col">
        {#each (section?.groups ?? []).filter((x) => x.kind === "rows" || store.unconfirmedUi) as g (g.title)}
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

        {#if store.settingsSection === 2}<MidiMap /><ControllerAssign /><MidiBridge />{#if store.unconfirmedUi}<MidiTest /><KnobAssign />{/if}{/if}

        {#if store.settingsSection === 5}
          <div><h3>Connection</h3><div class="card">
            <div class="row"><span class="lbl">Connected via</span><span class="val">{store.source === "sim" ? "Demo (simulator)" : sourceLabel(store.source)}</span></div>
            <div class="row"><span class="lbl">Name</span><span class="val">{sys("_name")}</span></div>
            <div class="row"><span class="lbl">Architecture</span><span class="val">{sys("_arch")}</span></div>
            <div class="row"><span class="lbl">Author</span><span class="val">{sys("_author")}</span></div>
          </div></div>
          <WifiCard />
          <div><h3>Backup</h3><div class="card">
            {#if store.backup}
              <div class="row" role="status" data-testid="backup-progress"><span class="lbl">Reading “{store.backup.name}”</span><span class="val">{store.backup.done + 1} of {store.backup.total}</span></div>
              <div class="act"><button type="button" data-testid="backup-cancel" onclick={() => store.cancelBackup()}>Cancel backup</button></div>
            {:else}
              <div class="act"><button type="button" data-testid="backup" disabled={store.busy} onclick={() => store.exportBackup().catch((e) => (store.writeError = e instanceof Error ? e.message : String(e)))}>Back up whole pedal…</button></div>
              <div class="act"><button type="button" data-testid="backup-restore" onclick={() => librarySheet.show("library")}>Restore from a backup file…</button></div>
            {/if}
          </div><p class="note">Reads every preset in turn (nothing on the pedal is changed), then goes back to the preset you had and saves one <code>.stompbackup.json</code> file wherever you choose (you are asked once it has been read). Needs no unsaved edits. To restore, import the file in the Library: its presets become snapshots you can apply to a preset or create as new presets (not on a real pedal yet; see the write policy).</p></div>
          {#if store.devMode}<div><h3>Whole setup</h3><div class="card"><PortableBackup /></div><p class="note">Development feature, not yet tried on a real pedal. One <code>.stompbundle.json</code> file with your Library snapshots and notes, setlists with their notes and PDFs, MIDI bridge rules, model and IR notes and effect templates, and optionally every pedal preset. It lists what it holds and what it leaves out. To restore, you see a preview first; nothing is replaced and nothing is written to the pedal. The files above still work on their own.</p></div>{/if}
          <div><h3>Models and IRs</h3><div class="card"><div class="act"><button type="button" data-testid="open-models" onclick={() => models.show("library")}>Manage models and IRs…</button></div></div><p class="note">Browse and download from TONE3000 into a library on this computer, and see what the pedal holds.</p></div>
        {:else if store.settingsSection === 6}
          <div class="appearance">
            <div class="left">
              <div>
                <h3>Theme</h3>
                <div class="themes" role="radiogroup" aria-label="Theme">
                  {#each THEMES as t (t)}
                    <button type="button" role="radio" class="tcard" class:on={store.theme === t} aria-checked={store.theme === t} data-testid="theme-{t}" onclick={() => store.setTheme(t)}>
                      <span class="thumb">
                        {#if t === "system"}
                          <span class="half" data-preview="dark"><i class="tbar"></i></span><span class="half r" data-preview="light"><i class="tbar"></i></span>
                          <span class="ta"></span>
                        {:else}
                          <span class="full" data-preview={t}><i class="tbar"></i><span class="ta"></span><span class="tb"></span></span>
                        {/if}
                      </span>
                      <span class="tl">{THEME_LABEL[t]}</span>
                    </button>
                  {/each}
                </div>
              </div>
              <div>
                <h3>Accent colour</h3>
                <div class="card swatches" role="radiogroup" aria-label="Accent colour">
                  {#each ACCENTS as a (a.hex)}
                    <button type="button" role="radio" class="sw" class:on={store.accent.toLowerCase() === a.hex.toLowerCase()} aria-checked={store.accent.toLowerCase() === a.hex.toLowerCase()} aria-label={a.label} data-testid="accent-{a.label.toLowerCase()}"
                      style="--sw: {a.hex}" onclick={() => store.setAccent(a.hex)}>
                      {#if store.accent.toLowerCase() === a.hex.toLowerCase()}<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--color-white)" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12l5 5L20 7"/></svg>{/if}
                    </button>
                  {/each}
                  <span class="vr"></span>
                  <label class="custom" class:on={customOn}>
                    <span class="well" style={customOn ? `background: ${store.accent}` : ""}></span>
                    <input type="color" aria-label="Custom colour" data-testid="accent-custom" value={store.accent} onchange={(e) => store.setAccent((e.currentTarget as HTMLInputElement).value)} />
                    <span class="cl">Custom</span>
                  </label>
                </div>
                <p class="note">Used for selected blocks, sliders, dials, focus rings and the Save button. Status colours (on, warning, error) don't change. Colours too light for white text are darkened.</p>
              </div>
              <div>
                <h3>{t("settings.language")}</h3>
                <div class="card">
                  <div class="row"><span class="lbl">{t("settings.language")}</span>
                    <select aria-label={t("settings.language")} data-testid="language" value={i18n.choice} onchange={(e) => i18n.set((e.currentTarget as HTMLSelectElement).value as LocaleChoice)}>
                      <option value="auto">{t("lang.auto")}</option>
                      {#each LOCALES.filter((l) => l !== "pseudo" || store.devMode) as l (l)}<option value={l}>{nativeName(l)}</option>{/each}
                    </select></div>
                </div>
                <p class="note">{t("settings.languageNote")}</p>
              </div>
              <div>
                <h3>Controls</h3>
                <div class="card">
                  <div class="row"><span class="lbl">Control style</span>
                    <div class="seg"><Segmented options={["Sliders", "Dials", "Faceplates"]} value={store.controlStyle === "sliders" ? "Sliders" : store.controlStyle === "faceplates" ? "Faceplates" : "Dials"} label="Default control style"
                      onpick={(o) => store.setControlStyle(o === "Faceplates" ? "faceplates" : o === "Dials" ? "dials" : "sliders")} /></div></div>
                </div>
                <p class="note">These are kept on this computer only; nothing is sent to the pedal.</p>
              </div>
            </div>
            <div class="right">
              <h3>Preview</h3>
              <div class="pv" role="img" aria-label="Preview of the selected theme and accent colour" data-preview={previewTheme} data-testid="appearance-preview">
                <div class="pvbar"><span class="pvname">Standard Clean Stereo - CR</span><span class="pvsave">Save</span></div>
                <div class="pvtiles">
                  {#each PV_TILES as [name, onl, sel] (name)}
                    <span class="pvt" class:sel><i class="pvled" class:on={onl}></i><span>{name}</span></span>
                  {/each}
                </div>
                <div class="pvcard">
                  {#each PV_ROWS as [lb, pct] (lb)}
                    <div class="pvrow"><span class="pvlb">{lb}</span><span class="pvtrack"><i class="pvfill" style="width: {pct}%"></i><i class="pvthumb" style="left: {pct}%"></i></span></div>
                  {/each}
                </div>
              </div>
              <span class="sr-only" data-testid="appearance">{THEME_LABEL[store.theme]}</span>
            </div>
          </div>
        {:else if store.settingsSection === 7}
          <div><h3>About</h3><div class="card" data-testid="about">
            <div class="row"><span class="lbl">Device</span><span class="val">{sys("_name")}</span></div>
            <div class="row"><span class="lbl">Firmware</span><span class="val">{sys("_ver")}</span></div>
            <div class="row"><span class="lbl">Device ID</span><span class="val" data-testid="device-id">{deviceId}</span></div>
          </div></div>
          {#if inTauri()}
            <div><h3>Updates</h3><div class="card" data-testid="updates">
              <div class="row"><span class="lbl">Check for updates at start</span><Switch on={updates.auto} label="Check for updates at start" testid="update-auto" onchange={(v) => updates.setAuto(v)} /></div>
              <div class="row">
                <span class="lbl" data-testid="update-status">{updates.available ? `Version ${updates.available.version} is available` : updates.status || "Nothing downloads until you ask."}</span>
                {#if updates.available}
                  <button type="button" class="upbt primary" data-testid="update-install" disabled={updates.installing} onclick={() => updates.install()}>{updates.installing ? "Installing…" : "Install and restart"}</button>
                {:else}
                  <button type="button" class="upbt" data-testid="update-check" disabled={updates.checking} onclick={() => updates.check()}>{updates.checking ? "Checking…" : "Check now"}</button>
                {/if}
              </div>
            </div>{#if updates.available?.notes}<p class="note" data-testid="update-notes">{updates.available.notes}</p>{/if}</div>
          {/if}
          <div><h3>Diagnostics</h3><div class="card"><Diagnostics /></div></div>
          <div><h3>Development</h3><div class="card">
            <div class="row" data-testid="dev-row"><span class="lbl">Development features</span><Switch on={store.devMode} label="Development features" testid="dev-switch" onchange={(v) => store.setDevMode(v)} /></div>
          </div><p class="note">Shows features that aren't confirmed on the pedal yet: choosing models, the Settings actions (clear chain, load default, factory reset), the MIDI test, assigning the Live knobs and editing MIDI assignments. They work in the demo and simulator without this switch. The pedal's own protections stay on: writes it hasn't been shown to take are still refused over USB, Bluetooth and Wi-Fi.</p></div>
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
  header { flex: none; height: var(--size-toolbar); display: flex; align-items: center; padding: 0 16px; background: var(--color-toolbar); border-bottom: 1px solid var(--hairline); }
  .side { width: 240px; } .side.end { display: flex; justify-content: flex-end; align-items: center; gap: 8px; }
  .ttl { flex: 1; text-align: center; font-size: 15px; font-weight: 600; }
  .body { flex: 1; display: flex; min-height: 0; }
  nav { width: 240px; flex: none; background: var(--color-sidebar); border-right: 1px solid var(--hairline); padding: 12px 8px; overflow: auto; }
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
  .appearance { display: flex; gap: 40px; max-width: 1040px; }
  .left { width: 600px; flex: none; display: flex; flex-direction: column; gap: 22px; }
  .right { flex: 1; min-width: 260px; }
  .themes { display: flex; gap: 14px; }
  .tcard { width: 184px; padding: 10px; border-radius: 14px; background: var(--color-surface); display: flex; flex-direction: column; align-items: center; gap: 10px; }
  .tcard.on { box-shadow: 0 0 0 2px var(--color-accent); }
  .tcard.on .tl { font-weight: 600; }
  .thumb { width: 100%; height: 92px; border-radius: 8px; position: relative; overflow: hidden; display: block; }
  .full, .half { position: absolute; top: 0; bottom: 0; background: var(--color-bg); }
  .full { left: 0; right: 0; } .half { left: 0; width: 50%; } .half.r { left: 50%; width: 50%; }
  .tbar { position: absolute; left: 0; right: 0; top: 0; height: 14px; background: var(--color-toolbar); }
  .ta, .tb { position: absolute; top: 26px; width: 30px; height: 26px; border-radius: 5px; }
  .ta { left: 10px; background: var(--color-accent); z-index: 1; }
  .tb { left: 46px; background: var(--color-surface); }
  .swatches { display: flex; gap: 14px; align-items: center; padding: 12px 14px; }
  .sw { width: 44px; height: 44px; border-radius: 50%; display: grid; place-items: center; background: radial-gradient(circle, var(--sw) 0 15px, transparent 16px); }
  .sw.on { background: radial-gradient(circle, var(--sw) 0 15px, transparent 16px), radial-gradient(circle, transparent 0 17px, var(--sw) 18px 20px, transparent 21px); }
  .vr { width: 1px; height: 28px; background: var(--color-separator); }
  .custom { position: relative; display: flex; align-items: center; gap: 8px; cursor: pointer; }
  .well { width: 32px; height: 32px; border-radius: 50%; display: block; background: conic-gradient(var(--color-danger), var(--color-warning), var(--color-success), var(--color-accent-teal), var(--color-accent), var(--color-accent-purple), var(--color-accent-pink), var(--color-danger)); }
  .custom.on .well { box-shadow: 0 0 0 2px var(--color-surface), 0 0 0 4px var(--color-accent); }
  .custom input { position: absolute; left: 0; top: 0; width: 32px; height: 32px; opacity: 0; cursor: pointer; }
  .cl { font-size: 12px; color: var(--muted); }
  .pv { border-radius: 14px; overflow: hidden; background: var(--color-bg); color: var(--color-text); border: 1px solid var(--color-separator); }
  .pvbar { height: 40px; padding: 0 14px; display: flex; align-items: center; justify-content: space-between; background: var(--color-toolbar); border-bottom: 1px solid var(--color-separator); }
  .pvname { font-weight: 600; }
  .pvsave { height: 24px; padding: 0 10px; border-radius: 7px; background: var(--color-accent); color: var(--color-white); font-size: 12px; font-weight: 500; display: flex; align-items: center; }
  .pvtiles { display: flex; gap: 8px; padding: 14px; }
  .pvt { flex: 1; height: 64px; border-radius: 10px; display: flex; flex-direction: column; justify-content: space-between; padding: 8px; background: var(--color-surface); font-size: 11px; font-weight: 600; }
  .pvt.sel { background: var(--color-accent); color: var(--color-white); }
  .pvled { width: 6px; height: 6px; border-radius: 50%; background: var(--color-text-tertiary); }
  .pvled.on { background: var(--color-success); }
  .pvcard { margin: 0 14px 14px; border-radius: 12px; overflow: hidden; background: var(--color-surface); }
  .pvrow { height: 52px; padding: 0 14px; display: flex; align-items: center; gap: 12px; border-bottom: 1px solid var(--color-separator); }
  .pvrow:last-child { border-bottom: 0; }
  .pvlb { width: 70px; }
  .pvtrack { flex: 1; height: 44px; position: relative; }
  .pvtrack::before { content: ""; position: absolute; left: 0; right: 0; top: 20px; height: 4px; border-radius: 2px; background: var(--color-track); }
  .pvfill { position: absolute; left: 0; top: 20px; height: 4px; border-radius: 2px; background: var(--color-accent); }
  .pvthumb { position: absolute; top: 8px; margin-left: -14px; width: 28px; height: 28px; border-radius: 50%; background: var(--color-white); box-shadow: 0 1px 4px rgba(0, 0, 0, 0.45); }
  .lbl { flex: 1; } .val { color: var(--muted); } .seg { width: 260px; max-width: 62%; display: flex; }
  .scrim { position: absolute; inset: 0; background: rgba(0, 0, 0, 0.5); z-index: 20; display: grid; place-items: center; }
  .dlg { width: min(400px, 92vw); padding: 22px 22px 16px; border-radius: 14px; background: var(--color-surface); border: 1px solid var(--color-track); box-shadow: 0 20px 60px rgba(0, 0, 0, 0.65); }
  .t { font-size: 17px; font-weight: 600; } .b { margin-top: 8px; color: var(--muted); line-height: 1.4; }
  input { display: block; width: 100%; margin-top: 10px; height: var(--size-touch); padding: 0 12px; border-radius: var(--radius-control); border: 1px solid var(--color-track); background: var(--fill); color: var(--color-text); font: inherit; }
  .btns { margin-top: 18px; display: flex; flex-direction: column; gap: 8px; }
  .bt { height: var(--size-touch); border-radius: 10px; background: var(--fill); font-size: 15px; }
  .bt.primary { background: var(--color-accent); color: var(--color-white); font-weight: 600; }
  .upbt { margin-left: auto; height: 34px; padding: 0 14px; border-radius: 9px; background: var(--fill); font-size: 14px; }
  .upbt.primary { background: var(--color-accent); color: var(--color-white); font-weight: 600; }
  .upbt:disabled { opacity: 0.45; }
  .bt.red { color: var(--color-danger); } .bt:disabled { opacity: 0.45; }
  @media (max-width: 899px) { nav { width: 150px; } .side { width: 80px; } main { padding: 20px 16px; } }
  /* iPhone portrait: the section list becomes a scrolling strip above the content so the controls get the full width */
  @media (max-width: 599px) {
    .body { flex-direction: column; }
    nav { width: auto; flex: none; display: flex; gap: 4px; padding: 6px 8px; border-right: 0; border-bottom: 1px solid var(--hairline); overflow-x: auto; overflow-y: hidden; }
    nav button { width: auto; flex: none; white-space: nowrap; }
    main { padding: 16px 12px; }
    .side { width: auto; }
    .seg { max-width: 70%; }
  }
</style>
