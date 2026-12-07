<script lang="ts">
  // Shows a stored PDF as stacked canvases (pdf.js, so it works in every webview: desktop, iPad, Android).
  // The library is loaded only when a PDF is actually shown.
  import { untrack } from "svelte";
  import { getPdf } from "../lib/pdfstore";
  import { t } from "../lib/i18n.svelte";
  // A PDF is untrusted data (it can arrive inside a setlist file), so there are bounds on how many
  // pages are drawn and how big a canvas may get, so a hostile file cannot exhaust memory.
  const MAX_PAGES = 60, MAX_CANVAS_PIXELS = 16_000_000;
  let { id, name }: { id: string; name: string } = $props();
  let host: HTMLElement | undefined = $state();
  let status = $state<"loading" | "ready" | "missing" | "error">("loading");

  $effect(() => {
    const key = id, el = host;
    if (!el) return;
    let cancelled = false;
    status = "loading";
    el.replaceChildren();
    (async () => {
      const blob = await getPdf(key);
      if (!blob) { if (!cancelled) status = "missing"; return; }
      const pdfjs = await import("pdfjs-dist");
      const worker = (await import("pdfjs-dist/build/pdf.worker.min.mjs?url")).default;
      pdfjs.GlobalWorkerOptions.workerSrc = worker;
      const doc = await pdfjs.getDocument({ data: new Uint8Array(await blob.arrayBuffer()) }).promise;
      const width = Math.max(320, el.clientWidth || 800);
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      for (let n = 1; n <= Math.min(doc.numPages, MAX_PAGES) && !cancelled; n++) {
        const page = await doc.getPage(n);
        const base = page.getViewport({ scale: 1 });
        let scale = (width / base.width) * dpr;
        if (base.width * base.height * scale * scale > MAX_CANVAS_PIXELS) scale = Math.sqrt(MAX_CANVAS_PIXELS / (base.width * base.height));
        const vp = page.getViewport({ scale });
        const canvas = document.createElement("canvas");
        canvas.width = Math.floor(vp.width); canvas.height = Math.floor(vp.height);
        canvas.style.width = "100%";
        canvas.setAttribute("role", "img");
        canvas.setAttribute("aria-label", untrack(() => t("chrome.pdf.page", { name, n, total: doc.numPages })));
        el.appendChild(canvas);
        await page.render({ canvas, viewport: vp }).promise;
        if (n === 1 && !cancelled) status = "ready";
      }
      if (!cancelled) status = "ready";
    })().catch(() => { if (!cancelled) status = "error"; });
    return () => { cancelled = true; };
  });
</script>

<div class="pdf" data-testid="live-pdf" data-status={status}>
  {#if status === "loading"}<p class="msg">{t("chrome.pdf.loading")}</p>{/if}
  {#if status === "missing"}<p class="msg">{t("chrome.pdf.missing")}</p>{/if}
  {#if status === "error"}<p class="msg">{t("chrome.pdf.error")}</p>{/if}
  <div class="pages" bind:this={host}></div>
</div>

<style>
  .pages { display: flex; flex-direction: column; gap: 12px; }
  .pages :global(canvas) { background: #fff; border-radius: 6px; }
  .msg { opacity: 0.7; font-size: 16px; }
</style>
