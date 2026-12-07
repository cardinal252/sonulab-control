<script lang="ts">
  // Right-click menu for a parametric EQ band; the same two actions as EqBandActions. Open it with a right-click on
  // a band's control or its handle, or the Menu key / Shift+F10 on a focused control (the browser sends the same event).
  import { store } from "../lib/store.svelte";
  import { bandHasGain, bandOf } from "../lib/eqBand";
  import { t } from "../lib/i18n.svelte";
  let { menu = $bindable(null) }: { menu: { x: number; y: number; base: string; index: number } | null } = $props();
  let openedAt = 0;
  $effect(() => { if (menu) { openedAt = Date.now(); queueMicrotask(() => document.querySelector<HTMLElement>('[data-testid="eq-band-menu"] button')?.focus()); } });
  const gain = $derived.by(() => { void store.rev; return menu && store.tree ? bandHasGain(store.tree, menu.base, menu.index) : false; });
  const close = () => (menu = null);
  const run = (what: "gain" | "band") => { const m = menu; close(); if (m) void store.resetEqBand(m.base, m.index, what); };
  const scrimClick = () => { if (Date.now() - openedAt > 400) close(); };
</script>

<svelte:window onkeydowncapture={(e) => { if (menu && e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); } /* captured first, so the editor dock does not also close */ }} onscroll={close} onresize={close} />
{#if menu}
  <div class="scrim" role="presentation" onclick={scrimClick} oncontextmenu={(e) => { e.preventDefault(); close(); }}></div>
  <div class="menu" role="menu" aria-label={t("editor.eq.bandActions", { n: menu.index + 1 })} data-testid="eq-band-menu" style="left: {menu.x}px; top: {menu.y}px">
    {#if gain}<button type="button" role="menuitem" data-testid="eqmenu-gain" onclick={() => run("gain")}>{t("editor.eq.resetGain")}</button>{/if}
    <button type="button" role="menuitem" data-testid="eqmenu-band" onclick={() => run("band")}>{t("editor.eq.resetBand")}</button>
  </div>
{/if}

<style>
  .scrim { position: fixed; inset: 0; z-index: 40; }
  .menu { position: fixed; z-index: 41; min-width: 190px; padding: 6px; border-radius: 12px; background: var(--color-separator); border: 1px solid var(--color-track); box-shadow: 0 10px 30px rgba(0, 0, 0, 0.45); display: flex; flex-direction: column; }
  .menu button { text-align: left; min-height: 40px; padding: 0 12px; border: 0; border-radius: 8px; background: transparent; color: inherit; font: inherit; font-size: 14px; }
  .menu button:hover:not(:disabled) { background: var(--fill); }
</style>
