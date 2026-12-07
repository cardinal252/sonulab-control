<script lang="ts">
  // The chain, in one of two views. Grid (default) is the tile strip. Faces shows each
  // block as its faceplate in a sideways-scrolling strip. Design: design/ChainScroll.dc.html.
  import { store } from "../lib/store.svelte";
  import ChainStrip from "./ChainStrip.svelte";
  import ChainFaces from "./ChainFaces.svelte";
  import Segmented from "./Segmented.svelte";
  import { t } from "../lib/i18n.svelte";
</script>

<div class="pick" class:ongrid={!store.facesView} data-testid="chain-view-pick">
  <Segmented options={["Grid", "Faces"]} value={store.chainView === "faces" ? "Faces" : "Grid"} label={t("editor.chainView.label")} text={(o) => (o === "Faces" ? t("editor.chainView.faces") : t("editor.chainView.grid"))} onpick={(o) => store.setChainView(o === "Faces" ? "faces" : "grid")} />
</div>
{#if store.facesView}<ChainFaces />{:else}<ChainStrip />{/if}

<style>
  .pick { display: flex; width: 200px; margin: 8px 16px 0 auto; flex: none; }
  /* In the grid it sits on the "Signal chain" caption row, so choosing between the views costs the chain no height
     (the last row must stay clear of the bottom bar for touch drags). Faces has its own rail: no overlap there. */
  .pick.ongrid { margin-bottom: -52px; position: relative; z-index: 3; }
</style>
