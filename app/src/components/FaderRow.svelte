<script lang="ts">
  import { t } from "../lib/i18n.svelte";
  import { store } from "../lib/store.svelte";
  import type { Node } from "../lib/model";
  let { title, bands, extras = [] }: { title: string; bands: Node[]; extras?: Node[] } = $props();
  /** Band faders are flattened to their defaults; the level fader is left alone. */
  const flatten = () => { if (store.requireEditing("flatten the EQ")) for (const n of bands) store.setValue(n.path, typeof n.meta.def === "number" ? n.meta.def : 0); };
</script>

<section class="sec" data-testid="fader-row">
  <div class="head"><h3>{title}</h3><button type="button" class="pill-btn" data-testid="flatten" onclick={flatten}>{t("editor.ctl.flatten")}</button></div>
  <div class="card">
    <div class="scale" aria-hidden="true"><span>+12</span><span>0</span><span>−12</span></div>
    {#each bands as n (n.path)}<Fader_ node={n} />{/each}
    {#each extras as n (n.path)}<span class="gap"></span><Fader_ node={n} tone="neutral" />{/each}
  </div>
</section>

<script lang="ts" module>
  import Fader_ from "./Fader.svelte";
</script>

<style>
  .sec { break-inside: avoid; margin-bottom: 20px; }
  .head { display: flex; align-items: center; justify-content: space-between; margin: 0 0 6px 14px; }
  h3 { margin: 0; font-size: 11px; font-weight: 600; color: var(--muted); }
  .pill-btn { color: var(--color-accent); min-height: 32px; }
  .card { background: var(--color-surface); border-radius: var(--radius-group); padding: 16px 18px 12px; display: flex; gap: 10px; overflow-x: auto; }
  .scale { width: 30px; height: 280px; margin-top: 22px; display: flex; flex-direction: column; justify-content: space-between; font-size: 10px; color: var(--color-text-tertiary); flex: none; }
  .gap { width: 4px; flex: none; }
</style>
