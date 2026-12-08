<script lang="ts">
  // IN 1 / IN 2 / OUT 1 / OUT 2 peak bars for the top bar, with a held peak marker. Read-only.
  import { onDestroy, onMount } from "svelte";
  import { meters, barLength, zone } from "../lib/meters.svelte";
  import { t } from "../lib/i18n.svelte";
  onMount(() => meters.start());
  onDestroy(() => meters.stop());
  const rows = $derived([
    ...meters.levels.inputs.map((db, i) => ({ id: `in${i + 1}`, label: t("header.meter.in", { n: i + 1 }), db, peak: meters.peaks.inputs[i] })),
    ...meters.levels.outputs.map((db, i) => ({ id: `out${i + 1}`, label: t("header.meter.out", { n: i + 1 }), db, peak: meters.peaks.outputs[i] })),
  ]);
  const text = (db: number | null) => (db === null ? t("header.meter.none") : db <= -100 ? t("header.meter.silent") : `${db.toFixed(0)} dB`);
</script>

<div class="meters" role="group" aria-label={t("header.meter.group")} data-testid="level-meters">
  {#each rows as r (r.id)}
    <div class="m" data-testid="meter-{r.id}" data-zone={r.db === null ? "none" : zone(r.peak ?? r.db)} role="meter" aria-label={r.label} aria-valuemin="-60" aria-valuemax="0" aria-valuenow={r.db ?? undefined} aria-valuetext={text(r.db)}>
      <span class="l">{r.label}</span>
      <span class="bar"><i style:width="{Math.round(barLength(r.db) * 100)}%"></i>{#if r.peak !== null}<b style:left="{Math.round(barLength(r.peak) * 100)}%"></b>{/if}</span>
    </div>
  {/each}
</div>

<style>
  .meters { display: grid; grid-template-columns: 1fr 1fr; gap: 2px 10px; width: 150px; flex: none; }
  .m { display: flex; align-items: center; gap: 4px; min-width: 0; }
  .l { width: 30px; flex: none; font-size: 9px; font-weight: 600; letter-spacing: 0.04em; color: var(--muted); }
  .bar { position: relative; flex: 1; height: 5px; border-radius: 3px; background: var(--color-track); overflow: hidden; }
  .bar i { display: block; height: 100%; background: var(--color-success); }
  .bar b { position: absolute; top: 0; width: 2px; height: 100%; background: var(--color-text); }
  .m[data-zone="hot"] .bar i { background: var(--color-warning); }
  .m[data-zone="clip"] .bar i { background: var(--color-danger); }
  .m[data-zone="none"] { opacity: 0.4; }
</style>
