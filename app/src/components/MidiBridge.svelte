<script lang="ts">
  import { onMount } from "svelte";
  import { store } from "../lib/store.svelte";
  import { bridgePorts, inTauri } from "../lib/api";
  import { bridgeTargets } from "../lib/midimap";
  import { TRANSFER_MAX_BYTES } from "../lib/transfer";
  import { t } from "../lib/i18n.svelte";
  import { BRIDGE_KINDS, isBridgeKind, type BridgeKind } from "../lib/prefs";
  const desktop = inTauri();
  let ports = $state<string[]>([]);
  let portError = $state("");
  const targets = $derived.by(() => { void store.rev; return store.tree ? bridgeTargets(store.tree) : []; });
  const label = (p: string) => targets.find((x) => x.path === p)?.label ?? p;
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
      if (f.size > TRANSFER_MAX_BYTES) throw new Error(t("prefs.bridge.fileTooLarge"));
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
  <h3>{t("prefs.bridge.title")}</h3>
  {#if !desktop}
    <div class="card"><div class="row"><span class="grow">{t("prefs.bridge.desktopOnly")}</span></div></div>
  {:else}
    <div class="card">
      <div class="row">
        <span class="grow">{ports.length ? t("prefs.bridge.listenOn") : t("prefs.bridge.noInput")}</span>
        <button type="button" data-testid="bridge-rescan" disabled={store.bridgeOn} onclick={refreshPorts}>{t("prefs.bridge.rescan")}</button>
        {#if store.bridgeOn}
          <button type="button" data-testid="bridge-toggle" onclick={() => store.stopBridge()}>{t("prefs.bridge.stop")}</button>
        {:else}
          <button type="button" data-testid="bridge-toggle" disabled={!listening || !store.tree} onclick={() => store.startBridge()}>{t("prefs.bridge.start")}</button>
        {/if}
      </div>
      {#each ports as p, i (i)}
        <div class="row" data-testid="bridge-port-row">
          <label class="ed grow"><input type="checkbox" class="chk" data-testid="bridge-port" aria-label={t("prefs.bridge.listenPort", { port: p })} disabled={store.bridgeOn} checked={!store.bridgeOff.includes(p)}
            onchange={(e) => store.setBridgePortOn(p, e.currentTarget.checked)} />{p}</label>
        </div>
      {/each}
      {#each store.bridgeRules as r, i (i)}
        <div class="row" data-testid="bridge-rule">
          <label class="num ed">{t("prefs.bridge.ch")} <input type="number" min="1" max="16" aria-label={t("prefs.bridge.channelAria")} value={r.channel ?? ""} placeholder={t("prefs.bridge.any")}
            onchange={(e) => set(i, { channel: e.currentTarget.value === "" ? null : Number(e.currentTarget.value) })} /></label>
          <select class="kind" aria-label={t("prefs.bridge.kindAria")} data-testid="bridge-kind" value={r.kind ?? "cc"}
            onchange={(e) => { const v = e.currentTarget.value; const kind: BridgeKind = isBridgeKind(v) ? v : "cc"; set(i, { kind: kind === "cc" ? undefined : kind, ...(kind === "cc14" && r.cc > 31 ? { cc: 1 } : {}) }); }}>
            {#each BRIDGE_KINDS as k (k)}<option value={k}>{t(`prefs.bridge.kind.${k}`)}</option>{/each}
          </select>
          {#if (r.kind ?? "cc") !== "pitchbend" && (r.kind ?? "cc") !== "pressure"}
            <label class="num ed"><input type="number" min="0" max={r.kind === "cc14" ? 31 : 127} aria-label={(r.kind ?? "cc") === "cc" ? t("prefs.bridge.ccAria") : t("prefs.bridge.numberAria")} data-testid="bridge-cc" value={r.cc} onchange={(e) => set(i, { cc: Number(e.currentTarget.value) })} /></label>
          {/if}
          <button type="button" data-testid="bridge-learn" disabled={!store.bridgeOn || (r.kind ?? "cc") !== "cc"} onclick={() => (store.bridgeLearn = store.bridgeLearn === i ? null : i)}>{store.bridgeLearn === i ? t("prefs.bridge.listening") : t("prefs.bridge.learn")}</button>
          <select aria-label={t("prefs.bridge.parameter")} data-testid="bridge-target" value={r.target} onchange={(e) => set(i, { target: e.currentTarget.value })}>
            <option value="">{t("prefs.bridge.chooseParam")}</option>
            {#if r.target && !targets.some((x) => x.path === r.target)}<option value={r.target}>{label(r.target)}</option>{/if}
            {#each targets as p (p.path)}<option value={p.path}>{p.label}</option>{/each}
          </select>
          <label class="num ed"><input type="number" min="0" max="100" aria-label={t("prefs.bridge.minAria")} value={r.min} onchange={(e) => set(i, { min: Number(e.currentTarget.value) })} />–<input type="number" min="0" max="100" aria-label={t("prefs.bridge.maxAria")} value={r.max} onchange={(e) => set(i, { max: Number(e.currentTarget.value) })} />%</label>
          <button type="button" aria-label={t("prefs.bridge.removeRule")} onclick={() => remove(i)}>✕</button>
        </div>
      {/each}
      <div class="row"><button type="button" data-testid="bridge-add" onclick={add}>{t("prefs.bridge.addRule")}</button><button type="button" data-testid="bridge-export" disabled={!store.bridgeRules.length} onclick={exportRules}>{t("prefs.bridge.exportRules")}</button>
        <button type="button" data-testid="bridge-import" onclick={() => fileInput?.click()}>{t("prefs.bridge.importRules")}</button>
        <input bind:this={fileInput} type="file" accept=".json,application/json" hidden data-testid="bridge-file" onchange={readRules} /><span class="grow"></span>
        {#if store.bridgeSeen}<span class="num" data-testid="bridge-seen">{t("prefs.bridge.last", { channel: store.bridgeSeen.channel, cc: store.bridgeSeen.cc, value: store.bridgeSeen.value })}</span>{/if}</div>
    </div>
    {#if store.bridgeError || portError || fileError}<p class="note err" data-testid="bridge-error">{fileError || store.bridgeError || portError}</p>{/if}
    <p class="note" data-testid="bridge-note">{t("prefs.bridge.note")}</p>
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
  select.kind { flex: none; }
  select { flex: 1; min-width: 0; min-height: 36px; padding: 0 8px; border: 0; border-radius: var(--radius-control); background: var(--fill); color: inherit; font: inherit; }
  button { min-height: 36px; padding: 0 14px; border: 0; border-radius: var(--radius-control); background: var(--fill); color: inherit; font: inherit; }
  button:disabled { opacity: 0.5; }
  .note { margin: 6px 14px 0; font-size: 11px; color: var(--color-text-tertiary); }
  .err { color: var(--color-danger, #d33); }
</style>
