<script lang="ts">
  // What the loaded preset holds, under the preset list: volume, tempo, the footswitch LED colour and which
  // blocks are on. Read-only; the colour is shown, never written (write-policy.md).
  import { store } from "../lib/store.svelte";
  import { chainSlots, currentPreset, formatFloat, isBlockOn } from "../lib/model";
  import { blockName } from "../lib/blocks";
  import { t } from "../lib/i18n.svelte";
  import { loadSummaryShown, saveSummaryShown } from "../lib/prefs";
  let shown = $state(loadSummaryShown());
  const setShown = (on: boolean) => { shown = on; saveSummaryShown(on); };
  const PST = "root\\app\\output\\pst";
  const info = $derived.by(() => {
    void store.rev;
    const tree = store.tree;
    if (!tree || !currentPreset(tree)) return null;
    const hex = String(tree.get(`${PST}\\color`)?.value ?? "");
    const level = tree.get(`${PST}\\level`);
    const tempo = tree.get(`${PST}\\tmp`);
    const blocks = chainSlots(tree).filter((s) => s.path).map((s) => ({ name: blockName(tree, s.path!), on: isBlockOn(tree, s.path!) === true }));
    return {
      colour: /^[0-9a-fA-F]{6}$/.test(hex) ? `#${hex.toUpperCase()}` : null,
      level: level ? formatFloat(level) : null,
      tempo: tempo ? formatFloat(tempo) : null,
      blocks,
      on: blocks.filter((b) => b.on).length,
    };
  });
</script>

{#if info && !shown}
  <button type="button" class="reopen" data-testid="preset-summary-show" onclick={() => setShown(true)}>{t("chrome.presets.detailShow")}</button>
{:else if info}
  <section class="sum" data-testid="preset-summary" aria-label={t("chrome.presets.detail")}>
    <div class="head"><h2>{t("chrome.presets.detail")}</h2><button type="button" class="x" aria-label={t("chrome.presets.detailHide")} title={t("chrome.presets.detailHide")} data-testid="preset-summary-hide" onclick={() => setShown(false)}>×</button></div>
    <dl>
      {#if info.level}<dt>{t("chrome.presets.detailLevel")}</dt><dd data-testid="sum-level">{info.level}</dd>{/if}
      {#if info.tempo}<dt>{t("chrome.presets.detailTempo")}</dt><dd data-testid="sum-tempo">{info.tempo}</dd>{/if}
      {#if info.colour}<dt>{t("chrome.presets.detailLed")}</dt><dd data-testid="sum-led"><i style:background={info.colour} aria-hidden="true"></i>{info.colour}</dd>{/if}
    </dl>
    <p class="chain">{t("chrome.presets.detailChain", { on: info.on, total: info.blocks.length })}</p>
    <ul data-testid="sum-chain">
      {#each info.blocks as b, i (i)}<li class:off={!b.on}><i class="dot" aria-hidden="true"></i>{b.name}</li>{/each}
    </ul>
  </section>
{/if}

<style>
  .sum { flex: none; border-top: 1px solid var(--hairline); padding: 8px 16px 12px; font-size: 12px; max-height: 40%; overflow: auto; }
  .head { display: flex; align-items: center; justify-content: space-between; min-height: 28px; }
  h2 { margin: 0; font-size: 11px; font-weight: 600; color: var(--muted); }
  .x { width: var(--size-touch); min-height: var(--size-touch); margin: -8px -12px -8px 0; display: grid; place-items: center; font-size: 20px; line-height: 1; color: var(--muted); border-radius: var(--radius-control); }
  .x:hover { color: var(--color-text); background: var(--fill); }
  .reopen { flex: none; min-height: var(--size-touch); border-top: 1px solid var(--hairline); padding: 0 16px; text-align: left; font-size: 12px; font-weight: 600; color: var(--color-accent); }
  dl { display: grid; grid-template-columns: auto 1fr; gap: 4px 12px; margin: 4px 0 8px; }
  dt { color: var(--muted); }
  dd { margin: 0; display: flex; align-items: center; gap: 6px; text-align: right; justify-content: flex-end; }
  dd i { width: 12px; height: 12px; border-radius: 50%; border: 1px solid var(--hairline); }
  .chain { margin: 0 0 4px; color: var(--muted); }
  ul { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: 1fr 1fr; gap: 2px 8px; }
  li { display: flex; align-items: center; gap: 6px; min-width: 0; }
  li.off { color: var(--color-text-tertiary); }
  .dot { width: 6px; height: 6px; border-radius: 50%; flex: none; background: var(--color-success, #30D158); }
  li.off .dot { background: var(--color-text-tertiary); }
</style>
