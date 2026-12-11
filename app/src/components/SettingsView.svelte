<script lang="ts">
  import { store } from "../lib/store.svelte";
  import { sourceLabel } from "../lib/api";
  import Diagnostics from "./Diagnostics.svelte";
  import UnitReport from "./UnitReport.svelte";
  import { SECTION_LABELS, navEntries, settingLabel, groupNote, groupTitle, maskId, sectionLabel, settingsSections, type SettingsGroup } from "../lib/settings";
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
  import { onMount, tick } from "svelte";
  import { ACCENTS, THEMES, type Theme } from "../lib/prefs";
  import Segmented from "./Segmented.svelte";
  import { updates } from "../lib/updates.svelte";
  import { firmware } from "../lib/firmware.svelte";
  import { hardwareBlock } from "../lib/policy";
  import { inTauri } from "../lib/api";
  import { i18n, t, nativeName, LOCALES, type LocaleChoice, type MessageKey } from "../lib/i18n.svelte";

  const sections = $derived(store.tree ? settingsSections(store.tree) : []);
  const section = $derived(sections[store.settingsSection] ?? sections[0]);
  const sys = (n: string) => { void store.rev; return String(store.tree?.get(`root\\sys\\${n}`)?.value ?? "–"); };
  let fwConfirm = $state(false);
  /** Why installing firmware is refused on this connection (the hardware gate), or null. */
  const fwBlock = $derived(hardwareBlock(store.source, "firmwareUpdate"));
  /** The pedal is in update mode: the marker node and the version text both say so (as the backend checks). */
  const fwUpdateMode = $derived((() => { void store.rev; return !!store.tree?.get("root\\sys\\_upd") && store.tree?.get("root\\sys\\_ver")?.value === "Update Mode"; })());
  const fwVersion = $derived((() => { const v = sys("_ver"); return v === "–" ? "" : v; })());
  // with "check for updates at start" on, look once per pedal version when About is opened; otherwise only on the button
  $effect(() => { if (store.devMode && store.settingsSection === 7 && updates.auto && fwVersion && !firmware.resultFor(fwVersion)) void firmware.check(fwVersion, true, store.footswitches === 1); });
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
  const themeLabel = (th: Theme) => t(th === "dark" ? "prefs.theme.dark" : th === "light" ? "prefs.theme.light" : "prefs.theme.system");
  const accentLabel = (l: string) => t(`prefs.theme.accent.${l.toLowerCase()}` as MessageKey);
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
  const styleLabel = (o: string) => t(o === "Sliders" ? "prefs.theme.sliders" : o === "Faceplates" ? "prefs.theme.faceplates" : "prefs.theme.dials");
  const label = (_g: SettingsGroup, n: Node) => `${settingLabel(n)}…`;

  const dialogOpen = () => !!document.querySelector('[role="dialog"], [role="alertdialog"], [role="listbox"]') || pending !== null || models.open || librarySheet.open;
  const typing = (el: EventTarget | null) => el instanceof HTMLElement && !!el.closest('input, textarea, select, [contenteditable], [role="slider"], [role="spinbutton"]');

  async function focusNav() { await tick(); document.querySelector<HTMLElement>('[data-testid="settings"] nav button.cur')?.focus(); }
  onMount(() => { void focusNav(); });

  // Up/Down step through the section list (from the list, or with nothing focused); Cmd/Ctrl+, moves focus into the section's controls;
  // Esc returns to the list, and from the list closes Settings.
  function winKey(e: KeyboardEvent) {
    if (e.defaultPrevented || dialogOpen()) return;
    const el = document.activeElement as HTMLElement | null;
    const inNav = !!el?.closest("nav");
    if ((e.key === "ArrowUp" || e.key === "ArrowDown") && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey) {
      if (typing(e.target) || !(inNav || !el || el === document.body)) return;
      const idx = navEntries().map((x) => x.index);
      const at = idx.indexOf(store.settingsSection);
      const next = idx[Math.max(0, Math.min(idx.length - 1, at + (e.key === "ArrowDown" ? 1 : -1)))];
      e.preventDefault();
      if (next !== undefined) { store.settingsSection = next; void tick().then(() => document.querySelector<HTMLElement>(`[data-testid="nav-${next}"]`)?.focus()); }
    } else if (e.key === "," && (e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey) {
      e.preventDefault();
      void tick().then(() => document.querySelector<HTMLElement>('[data-testid="settings"] main :is([role="slider"], input, select, button, textarea):not(:disabled)')?.focus());
    } else if (e.key === "Escape") {
      e.preventDefault();
      if (!inNav && el && el !== document.body && el.closest("main")) void focusNav();
      else store.closeSettings();
    }
  }
</script>

<svelte:window onkeydown={winKey} />

{#snippet icon(name: string)}
<svg class="ic" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
  <!-- stroke icons on a 24 grid, keyed by the English section id -->
  {#if name === "Input and output"}<path d="M3 12h4l2-6 4 12 2-6h6" />
  {:else if name === "Controllers"}<rect x="3" y="14" width="18" height="6" rx="1.5" /><path d="M12 14V6" /><circle cx="12" cy="4.5" r="1.5" />
  {:else if name === "MIDI"}<circle cx="12" cy="12" r="9" /><circle cx="8" cy="12" r=".8" /><circle cx="9.5" cy="8" r=".8" /><circle cx="14.5" cy="8" r=".8" /><circle cx="16" cy="12" r=".8" />
  {:else if name === "Tuner"}<path d="M12 3v18" /><path d="M8 3v4M16 3v4" /><path d="M5 21h14" />
  {:else if name === "Chain"}<rect x="2" y="9" width="6" height="6" rx="1" /><rect x="16" y="9" width="6" height="6" rx="1" /><path d="M8 12h8" />
  {:else if name === "Device"}<rect x="6" y="3" width="12" height="18" rx="2" /><circle cx="12" cy="9" r="2.5" /><circle cx="12" cy="16" r="1" />
  {:else if name === "Theme"}<path d="M12 3a9 9 0 1 0 0 18c1.2 0 1.8-.8 1.8-1.7 0-1.3-1-1.5-1-2.6 0-.9.7-1.7 1.7-1.7H17a4 4 0 0 0 4-4C21 6.5 17 3 12 3z" /><circle cx="7.5" cy="11" r=".8" /><circle cx="10" cy="7" r=".8" /><circle cx="15" cy="7.5" r=".8" />
  {:else if name === "About"}<circle cx="12" cy="12" r="9" /><path d="M12 11v6" /><path d="M12 7.5h0" />
  {:else}<path d="M4 18V8M9 18V4M14 18v-7M19 18V6" /><path d="M3 21h18" />{/if}
</svg>
{/snippet}

<div class="settings" data-testid="settings">
  <header>
    <div class="side"></div>
    <div class="ttl">{t("prefs.settings.title")}</div>
    <div class="side end"><EditToggle /><button type="button" class="pill-btn primary" data-testid="settings-done" onclick={() => store.closeSettings()}>{t("prefs.settings.done")}</button></div>
  </header>
  <div class="body">
    <nav aria-label={t("prefs.settings.sections")}>
      {#each navEntries() as e (e.label)}
        {#if e.heading}<div class="grp" data-testid="nav-group">{e.heading}</div>{/if}
        <button type="button" class:cur={store.settingsSection === e.index} aria-current={store.settingsSection === e.index ? "true" : undefined} data-testid="nav-{e.index}" aria-describedby="nav-note-{e.index}" onclick={() => (store.settingsSection = e.index)}>{@render icon(e.label)}<span>{sectionLabel(e.label)}</span><small id="nav-note-{e.index}" aria-hidden="true">{e.note}</small></button>
      {/each}
    </nav>
    <main>
      <h1 data-testid="settings-title">{sectionLabel(SECTION_LABELS[store.settingsSection])}</h1>
      <div class="col">
        {#each (section?.groups ?? []).filter((x) => x.kind !== "danger" || store.unconfirmedUi) as g (g.title)}
          <div>
            <h3>{groupTitle(g.title)}</h3>
            <div class="card">
              {#each g.nodes as n (n.path)}
                {#if g.kind === "rows"}<SettingsRow node={n} />
                {:else}
                  <div class="act"><button type="button" class:danger={g.kind === "danger"} data-testid={g.kind === "danger" ? "danger-action" : "action"} onclick={() => ask(n, g.kind === "danger")}>{label(g, n)}</button></div>
                {/if}
              {/each}
            </div>
            {#if g.note}<p class="note">{groupNote(g.note)}</p>{/if}
          </div>
        {/each}

        {#if store.settingsSection === 2}<MidiMap /><ControllerAssign /><MidiBridge /><MidiTest />{#if store.unconfirmedUi}<KnobAssign />{/if}{/if}

        {#if store.settingsSection === 5}
          <div><h3>{t("prefs.device.connection")}</h3><div class="card">
            <div class="row"><span class="lbl">{t("prefs.device.connectedVia")}</span><span class="val">{store.source === "sim" ? t("prefs.device.demo") : sourceLabel(store.source)}</span></div>
            <div class="row"><span class="lbl">{t("prefs.device.name")}</span><span class="val">{sys("_name")}</span></div>
            <div class="row"><span class="lbl">{t("prefs.device.arch")}</span><span class="val">{sys("_arch")}</span></div>
            <div class="row"><span class="lbl">{t("prefs.device.author")}</span><span class="val">{sys("_author")}</span></div>
          </div></div>
          <WifiCard />
          <div><h3>{t("prefs.device.backup")}</h3><div class="card">
            {#if store.backup}
              <div class="row" role="status" data-testid="backup-progress"><span class="lbl">{t("prefs.device.reading", { name: store.backup.name })}</span><span class="val">{t("prefs.device.progress", { done: store.backup.done + 1, total: store.backup.total })}</span></div>
              <div class="act"><button type="button" data-testid="backup-cancel" onclick={() => store.cancelBackup()}>{t("prefs.device.cancelBackup")}</button></div>
            {:else}
              <div class="act"><button type="button" data-testid="backup" disabled={store.busy} onclick={() => store.exportBackup().catch((e) => (store.writeError = e instanceof Error ? e.message : String(e)))}>{t("prefs.device.backupAll")}</button></div>
              <div class="act"><button type="button" data-testid="backup-restore" onclick={() => librarySheet.show("library")}>{t("prefs.device.restoreFile")}</button></div>
            {/if}
          </div><p class="note">{t("prefs.device.backupNote", { file: ".stompbackup.json" })}</p></div>
          {#if store.devMode}<div><h3>{t("prefs.device.wholeSetup")}</h3><div class="card"><PortableBackup /></div><p class="note">{t("prefs.device.wholeNote", { file: ".stompbundle.json" })}</p></div>{/if}
        {:else if store.settingsSection === 6}
          <div class="appearance">
            <div class="left">
              <div>
                <h3>{t("prefs.theme.title")}</h3>
                <div class="themes" role="radiogroup" aria-label={t("prefs.theme.title")}>
                  {#each THEMES as th (th)}
                    <button type="button" role="radio" class="tcard" class:on={store.theme === th} aria-checked={store.theme === th} data-testid="theme-{th}" onclick={() => store.setTheme(th)}>
                      <span class="thumb">
                        {#if th === "system"}
                          <span class="half" data-preview="dark"><i class="tbar"></i></span><span class="half r" data-preview="light"><i class="tbar"></i></span>
                          <span class="ta"></span>
                        {:else}
                          <span class="full" data-preview={th}><i class="tbar"></i><span class="ta"></span><span class="tb"></span></span>
                        {/if}
                      </span>
                      <span class="tl">{themeLabel(th)}</span>
                    </button>
                  {/each}
                </div>
              </div>
              <div>
                <h3>{t("prefs.theme.accent")}</h3>
                <div class="card swatches" role="radiogroup" aria-label={t("prefs.theme.accent")}>
                  {#each ACCENTS as a (a.hex)}
                    <button type="button" role="radio" class="sw" class:on={store.accent.toLowerCase() === a.hex.toLowerCase()} aria-checked={store.accent.toLowerCase() === a.hex.toLowerCase()} aria-label={accentLabel(a.label)} data-testid="accent-{a.label.toLowerCase()}"
                      style="--sw: {a.hex}" onclick={() => store.setAccent(a.hex)}>
                      {#if store.accent.toLowerCase() === a.hex.toLowerCase()}<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--color-white)" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12l5 5L20 7"/></svg>{/if}
                    </button>
                  {/each}
                  <span class="vr"></span>
                  <label class="custom" class:on={customOn}>
                    <span class="well" style={customOn ? `background: ${store.accent}` : ""}></span>
                    <input type="color" aria-label={t("prefs.theme.customColour")} data-testid="accent-custom" value={store.accent} onchange={(e) => store.setAccent((e.currentTarget as HTMLInputElement).value)} />
                    <span class="cl">{t("prefs.theme.custom")}</span>
                  </label>
                </div>
                <p class="note">{t("prefs.theme.accentNote")}</p>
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
                <h3>{t("prefs.theme.controls")}</h3>
                <div class="card">
                  <div class="row"><span class="lbl">{t("prefs.theme.controlStyle")}</span>
                    <div class="seg"><Segmented options={["Sliders", "Dials", "Faceplates"]} text={styleLabel} value={store.controlStyle === "sliders" ? "Sliders" : store.controlStyle === "faceplates" ? "Faceplates" : "Dials"} label={t("prefs.theme.defaultControlStyle")}
                      onpick={(o) => store.setControlStyle(o === "Faceplates" ? "faceplates" : o === "Dials" ? "dials" : "sliders")} /></div></div>
                </div>
                <p class="note">{t("prefs.theme.controlsNote")}</p>
              </div>
            </div>
            <div class="right">
              <h3>{t("prefs.theme.preview")}</h3>
              <div class="pv" role="img" aria-label={t("prefs.theme.previewLabel")} data-preview={previewTheme} data-testid="appearance-preview">
                <div class="pvbar"><span class="pvname">Standard Clean Stereo - CR</span><span class="pvsave">{t("header.save")}</span></div>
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
              <span class="sr-only" data-testid="appearance">{themeLabel(store.theme)}</span>
            </div>
          </div>
        {:else if store.settingsSection === 7}
          <div><h3>{t("prefs.about.title")}</h3><div class="card" data-testid="about">
            <div class="row"><span class="lbl">{t("prefs.about.device")}</span><span class="val">{sys("_name")}</span></div>
            <div class="row"><span class="lbl">{t("prefs.about.firmware")}</span><span class="val">{sys("_ver")}</span></div>
            <div class="row"><span class="lbl">{t("prefs.about.deviceId")}</span><span class="val" data-testid="device-id">{deviceId}</span></div>
          </div></div>
          {#if store.devMode}<div><h3>{t("prefs.fw.title")}</h3><div class="card" data-testid="firmware">
            <div class="row">
              <span class="lbl" data-testid="firmware-status">{firmware.line(fwVersion)}</span>
              {#if firmware.resultFor(fwVersion)?.state === "newer"}
                <button type="button" class="upbt primary" data-testid="firmware-open" onclick={() => firmware.openPage(store.footswitches === 1)}>{t("prefs.fw.openPage")}</button>
              {/if}
              <button type="button" class="upbt" data-testid="firmware-check" disabled={firmware.checking || !fwVersion} onclick={() => firmware.check(fwVersion, false, store.footswitches === 1)}>{firmware.checking ? t("prefs.about.checking") : t("prefs.fw.check")}</button>
            </div>
            {#if inTauri()}
              <div class="row">
                <span class="lbl" data-testid="fw-install-hint">{t("prefs.fw.install.hint")}</span>
              </div>
              <div class="row">
                <span class="lbl" data-testid="fw-file">{firmware.file ? t("prefs.fw.install.chosen", { name: firmware.file.name, size: (firmware.file.size / 1048576).toFixed(1) }) : t("prefs.fw.install.title")}</span>
                <button type="button" class="upbt" data-testid="fw-choose" disabled={firmware.installing} onclick={() => { fwConfirm = false; void firmware.choose(); }}>{t("prefs.fw.install.choose")}</button>
                {#if firmware.file && !fwConfirm}
                  <button type="button" class="upbt primary" data-testid="fw-install" disabled={firmware.installing || !!fwBlock || !fwUpdateMode} onclick={() => (fwConfirm = true)}>{t("prefs.fw.install.go")}</button>
                {/if}
              </div>
              {#if firmware.file && (fwBlock || !fwUpdateMode)}<div class="row"><span class="lbl" data-testid="fw-blocked">{fwBlock ?? t("prefs.fw.install.notUpdateMode")}</span></div>{/if}
              {#if fwConfirm && firmware.file}
                <div class="row" data-testid="fw-confirm">
                  <span class="lbl">{t("prefs.fw.install.confirm", { name: firmware.file.name })}</span>
                  <button type="button" class="upbt primary" data-testid="fw-confirm-go" disabled={firmware.installing} onclick={() => { fwConfirm = false; void firmware.install(); }}>{t("prefs.fw.install.confirmGo")}</button>
                  <button type="button" class="upbt" data-testid="fw-confirm-cancel" onclick={() => (fwConfirm = false)}>{t("prefs.cancel")}</button>
                </div>
              {/if}
              {#if firmware.installing}
                <div class="row"><span class="lbl" data-testid="fw-progress">{t("prefs.fw.install.running", { percent: Math.floor((firmware.progress.done * 100) / Math.max(1, firmware.progress.total)) })}</span></div>
              {:else if firmware.installNote}
                <div class="row"><span class="lbl" data-testid="fw-note">{firmware.installNote}</span></div>
              {/if}
            {/if}
          </div><p class="note">{t("prefs.fw.note")}</p></div>{/if}
          {#if inTauri()}
            <div><h3>{t("prefs.about.updates")}</h3><div class="card" data-testid="updates">
              <div class="row"><span class="lbl">{t("prefs.about.checkAtStart")}</span><Switch on={updates.auto} label={t("prefs.about.checkAtStart")} testid="update-auto" onchange={(v) => updates.setAuto(v)} /></div>
              <div class="row">
                <span class="lbl" data-testid="update-status">{updates.available ? t(updates.ready ? "prefs.about.ready" : "prefs.about.available", { version: updates.available.version }) : updates.status || t("prefs.about.nothingDownloads")}</span>
                {#if updates.available}
                  {#if !updates.ready}<button type="button" class="upbt" data-testid="update-download" disabled={updates.downloading || updates.installing} onclick={() => updates.download()}>{updates.downloading ? t("prefs.about.downloading") : t("prefs.about.download")}</button>{/if}
                  <button type="button" class="upbt primary" data-testid="update-install" disabled={updates.installing || updates.downloading} onclick={() => updates.install()}>{updates.installing ? t("prefs.about.installing") : t("prefs.about.installRestart")}</button>
                {:else}
                  <button type="button" class="upbt" data-testid="update-check" disabled={updates.checking} onclick={() => updates.check()}>{updates.checking ? t("prefs.about.checking") : t("prefs.about.checkNow")}</button>
                {/if}
              </div>
            </div>{#if updates.available?.notes}<p class="note" data-testid="update-notes">{updates.available.notes}</p>{/if}</div>
          {/if}
          <div><h3>{t("prefs.report.title")}</h3><div class="card"><UnitReport /></div></div>
          <div><h3>{t("prefs.about.diagnostics")}</h3><div class="card"><Diagnostics /></div></div>
          <div><h3>{t("prefs.about.development")}</h3><div class="card">
            <div class="row" data-testid="dev-row"><span class="lbl">{t("prefs.about.devFeatures")}</span><Switch on={store.devMode} label={t("prefs.about.devFeatures")} testid="dev-switch" onchange={(v) => store.setDevMode(v)} /></div>
          </div><p class="note">{t("prefs.about.devNote")}</p></div>
        {/if}
      </div>
    </main>
  </div>

  {#if pending}
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div class="scrim" onkeydown={key}>
      <div class="dlg" role="alertdialog" aria-modal="true" aria-labelledby="sc-t" data-testid="action-confirm">
        <div id="sc-t" class="t">{t("prefs.confirm.title", { desc: pending.node.desc })}</div>
        <div class="b">
          {#if pending.danger}
            {t("prefs.confirm.danger")}
            <input aria-label={t("prefs.confirm.dangerInput")} data-testid="reset-input" bind:value={typed} autocomplete="off" />
          {:else}
            {t("prefs.confirm.chain")}
          {/if}
        </div>
        <div class="btns">
          <button type="button" class="bt" class:primary={!pending.danger} class:red={pending.danger} data-testid="action-confirm-ok"
            disabled={pending.danger && typed.trim().toUpperCase() !== "RESET"} onclick={confirm}>{pending.node.desc}</button>
          <button type="button" class="bt" data-testid="action-confirm-cancel" onclick={() => (pending = null)}>{t("prefs.cancel")}</button>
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
  nav .grp { padding: 14px 12px 4px; font-size: 11px; font-weight: 600; letter-spacing: 0.06em; text-transform: uppercase; color: var(--muted); }
  nav button { width: 100%; min-height: var(--size-touch); display: grid; grid-template-columns: 20px 1fr; column-gap: 10px; align-items: center; align-content: center; padding: 6px 12px; border-radius: var(--radius-control); text-align: left; font-size: 14px; }
  nav button .ic { grid-row: 1 / span 2; flex: none; }
  nav button small { grid-column: 2; font-size: 12px; color: var(--muted); }
  nav button:focus-visible { outline: 2px solid var(--color-accent); outline-offset: -2px; }
  nav button.cur:focus-visible { outline-color: var(--color-white); }
  nav button.cur { background: var(--color-accent); color: var(--color-white); }
  nav button.cur small { color: var(--color-white); opacity: 0.85; }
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
    nav button { width: auto; flex: none; white-space: nowrap; display: flex; gap: 8px; }
    nav .grp, nav button small { display: none; }
    main { padding: 16px 12px; }
    .side { width: auto; }
    .seg { max-width: 70%; }
  }
</style>
