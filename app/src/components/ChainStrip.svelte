<script lang="ts">
  import { setDragGhost } from "../lib/dragghost";
  import { onDestroy, onMount } from "svelte";
  import { tick } from "svelte";
  import { store } from "../lib/store.svelte";
  import { chainSlots, isBlockOn } from "../lib/model";
  import { viewport } from "../lib/viewport.svelte";
  import { DEFAULT_LINK, LOCKED_NOTICE, PARALLEL_LINK, chainItems, hasSpecialRouting, neighbourSlot, nextOccupied, parseChain, prevOccupied } from "../lib/chain";
  import { GENERIC_ICON, blockCategory, blockIcon, blockName, effectiveBlock } from "../lib/blocks";
  import AddEffect from "./AddEffect.svelte";
  const slots = $derived.by(() => { void store.rev; return store.tree ? chainSlots(store.tree) : []; });
  const chain = $derived.by(() => { void store.rev; return store.tree ? parseChain(store.tree) : null; });
  const on = (path: string) => { void store.rev; return store.tree ? isBlockOn(store.tree, effectiveBlock(store.tree, path)) : null; };
  const name = (path: string) => { void store.rev; return store.tree ? blockName(store.tree, path) : ""; };
  const locked = (i: number) => chain?.fixed[i] ?? false;
  /** With nothing selected the chain has the whole screen and bigger tiles. */
  const full = $derived(store.selected === null);
  /** One item per slot, except that blocks joined by parallel links form one item whose blocks stack in a column. */
  const items = $derived(chain ? chainItems(chain) : []);
  /** The link after the block in slot `i`: "s" (series), "p" (parallel) or null (nothing after it, or routing the app does not edit). */
  const linkAfter = (i: number): "s" | "p" | null => {
    if (!chain?.slots[i] || nextOccupied(chain, i) < 0) return null;
    const t = chain.links[i];
    return t === PARALLEL_LINK ? "p" : t === DEFAULT_LINK ? "s" : null;
  };
  const groupLabel = (g: number[]) => `Parallel: ${g.map((i) => (slots[i]?.path ? name(slots[i].path) : "")).filter(Boolean).join(", ")}`;
  const perLine = $derived(viewport.wide ? 6 : viewport.narrow ? 3 : 4);
  const lines = $derived.by(() => {
    const out: { slots: number[] }[][] = [];
    for (let i = 0; i < items.length; i += perLine) out.push(items.slice(i, i + perLine));
    return out;
  });
  const RC = $derived(perLine + 2); // the column the wire loops through
  const lastLen = $derived(lines.length ? lines[lines.length - 1].length : 0);
  const outCol = $derived(2 + lastLen);
  /** Each line is as many rows tall as its biggest parallel group, so the group's blocks stack in one column. */
  const rowPlan = $derived.by(() => {
    const rows: number[] = [];
    const start: number[] = [], n: number[] = [], gap: number[] = [];
    lines.forEach((line, k) => {
      // The layout never changes while a block is dragged (only the dragged block lifts): the open "Parallel" slot
      // is laid over the label area under each block instead of adding a row.
      n[k] = Math.max(1, ...line.map((it) => it.slots.length));
      start[k] = rows.length + 1;
      for (let m = 0; m < n[k]; m++) rows.push(rowH);
      if (k < lines.length - 1) { rows.push(GR); gap[k] = rows.length; }
    });
    return { rows, start, n, gap };
  });
  /** Where item `q` (0-based, in display order) sits: its column and first row. */
  const place = (q: number) => ({ col: 2 + (q % perLine), row: rowPlan.start[Math.floor(q / perLine)] });
  const placedItems = $derived(items.map((it, q) => ({ it, q, ...place(q) })));
  /** The wire in front of each item (wire k = before slot k): 14 = after the last item. */
  const wires = $derived.by(() => {
    const out: { k: number; col: number; row: number }[] = [];
    items.forEach((it, q) => {
      const at = q === 0 ? { col: 1, row: rowPlan.start[0] } : place(q - 1);
      out.push({ k: q === 0 ? 0 : it.slots[0], ...at });
    });
    if (items.length) { const at = place(items.length - 1); out.push({ k: 14, ...at }); }
    return out;
  });
  const T = $derived(full ? 80 : 56);
  const rowH = $derived(full ? 150 : 106);
  const GR = $derived(full ? 52 : 40);
  const MID = $derived(Math.round(GR / 2));
  const pad = $derived(Math.round((rowH - (T + 6 + 34)) / 2));
  /** The open Parallel slot is a tile under a block (label area and below): the last line needs that much room under its row. */
  const slotRoom = $derived(Math.max(0, pad + 2 * T + 22 - rowH) + 4);
  const cy = $derived(pad + Math.round(T / 2)); // the wire runs through the middle of the tiles
  let wirePicker = $state<number | null>(null);
  const wireLabel = (k: number) => (k === 0 ? "Add a block at the start of the chain" : k === 14 ? "Add a block at the end of the chain" : `Insert a block after slot ${k}`);
  function openWire(k: number) {
    if (store.requireEditing("add effects")) wirePicker = k;
  }

  /**
   * Clicking a block selects it (the editor opens at once). Clicking the selected block again closes the
   * editor, but only after a short wait: a second click or a double-click/double-tap within it cancels the
   * close, so toggling a block on or off never closes the editor.
   */
  const CLOSE_DELAY_MS = 250;
  let closeTimer: ReturnType<typeof setTimeout> | undefined;
  function cancelClose() { clearTimeout(closeTimer); closeTimer = undefined; }
  // A pending close must not outlive the strip (it would close the next session's editor).
  onDestroy(cancelClose);
  const MASTER = "root\\app\\output";
  function pick(path: string) {
    if (Date.now() - lastLift < 500) return; // the click that follows letting go of a lifted block
    if (closeTimer) { cancelClose(); return; } // the second click of a double-click
    if (store.selected !== path) { store.select(path); return; }
    closeTimer = setTimeout(() => { closeTimer = undefined; store.closeEditor(); }, CLOSE_DELAY_MS);
  }

  /**
   * Exactly one drop zone is highlighted at a time: every dragover claims the highlight, and a dragleave only clears
   * it if no other zone has claimed it a moment later. (dragleave also fires when the pointer moves onto a child of
   * the zone, and WebKit does not say where it went, so reacting to it at once makes the highlight flash.)
   */
  let leaveTimer: ReturnType<typeof setTimeout> | undefined;
  function hover(h: { over?: number; block?: number; lane?: number; wire?: number; bin?: boolean } = {}) {
    clearTimeout(leaveTimer);
    over = h.over ?? null; overBlock = h.block ?? null; overLane = h.lane ?? null; overWire = h.wire ?? null; overBin = !!h.bin;
  }
  const leave = () => { clearTimeout(leaveTimer); leaveTimer = setTimeout(() => hover(), 90); };
  onDestroy(() => clearTimeout(leaveTimer));
  /** Which input jacks have a cable in (the pedal's own read-only status). */
  const inputs = $derived.by(() => { void store.rev; return [1, 2].map((n) => store.tree?.get(`root\\settings\\input\\_connected${n}`)?.value === "YES"); });
  let dragFrom = $state<number | null>(null);
  let armed = $state(false); // drag visuals start a tick after dragstart
  let overWire = $state<number | null>(null);
  let overBin = $state(false);
  let over = $state<number | null>(null);
  let picker = $state<number | null>(null);
  let replacing = $state(false);
  const endDrag = () => { armed = false; dragFrom = null; over = null; overBlock = null; overLane = null; overWire = null; overBin = false; };

  function dragStart(e: DragEvent, i: number) {
    if (!store.requireEditing("rearrange effects")) return e.preventDefault();
    if (locked(i)) { store.notice = LOCKED_NOTICE; return e.preventDefault(); }
    if (e.dataTransfer) { e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", String(i)); }
    setDragGhost(e, e.currentTarget as HTMLElement, undefined, true); // the picture is the block alone, taken before anything restyles
    // Restyling in the dragstart handler itself makes WebKit/Chromium cancel or flicker the drag; wait a tick.
    dragFrom = i;
    setTimeout(() => { if (dragFrom === i) armed = true; }, 0);
  }
  // A double-click (or a touch double-tap) on a tile toggles it; the first click only selects.
  let lastTap = { slot: -1, at: 0 };
  let lastTouchToggle = 0;
  function toggleTile(i: number) {
    cancelClose();
    const p = slots[i]?.path;
    if (dragFrom !== null || !p) return;
    store.toggleBlock(p);
  }
  function tilePointerUp(e: PointerEvent, i: number) {
    if (e.pointerType !== "touch") return;
    const now = Date.now();
    const again = lastTap.slot === i && now - lastTap.at < 350;
    lastTap = again ? { slot: -1, at: 0 } : { slot: i, at: now };
    if (again) { lastTouchToggle = now; toggleTile(i); }
  }
  function tileDblClick(i: number) {
    if (Date.now() - lastTouchToggle < 600) return; // the touch double-tap already did it
    toggleTile(i);
  }
  /** A block can be dropped on an empty slot, a wire, the bin, a block (they swap) or an open "Parallel" slot. */
  const dropOnBlock = (i: number) => !!slots[i]?.path;
  let overBlock = $state<number | null>(null);
  let overLane = $state<number | null>(null);
  function dragOver(e: DragEvent, i: number) {
    if (dragFrom === null) return;
    if (dropOnBlock(i)) {
      if (i === dragFrom || locked(i)) { hover(); return; } // no preventDefault: the drop is refused
      e.preventDefault();
      hover({ block: i });
      return;
    }
    if (locked(i)) { hover(); return; }
    e.preventDefault();
    hover({ over: i });
  }
  function drop(e: DragEvent, i: number) {
    e.preventDefault();
    const from = dragFrom;
    endDrag();
    if (from === null) return;
    if (dropOnBlock(i)) { if (i !== from) void store.swapBlocks(from, i); }
    else void store.moveBlock(from, i);
  }
  function laneOver(e: DragEvent, last: number) {
    if (dragFrom === null) return;
    e.preventDefault();
    hover({ lane: last });
  }
  function laneDrop(e: DragEvent, last: number) {
    e.preventDefault();
    const from = dragFrom;
    endDrag();
    if (from !== null) void store.parallelLane(from, last);
  }
  function wireOver(e: DragEvent, k: number) {
    if (dragFrom === null) return;
    e.preventDefault();
    hover({ wire: k });
  }
  function wireDrop(e: DragEvent, k: number) {
    e.preventDefault();
    const from = dragFrom;
    endDrag();
    if (from !== null) void store.moveToWire(from, k);
  }
  function dropTrash(e: DragEvent) {
    e.preventDefault();
    const from = dragFrom;
    endDrag();
    if (from !== null) void store.removeBlock(from);
  }
  async function key(e: KeyboardEvent, i: number) {
    if ((e.key === "b" || e.key === "B" || (e.key === "Enter" && e.shiftKey)) && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      toggleTile(i);
      return;
    }
    const dir = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0;
    if (dir && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) {
      // Plain arrows move the focus (and the selection) to the neighbouring block; Shift+arrow reorders.
      e.preventDefault();
      if (!chain) return;
      const j = dir > 0 ? nextOccupied(chain, i) : prevOccupied(chain, i);
      const target = j >= 0 ? slots[j]?.path : undefined;
      if (!target) return;
      store.select(target);
      await tick();
      document.querySelector<HTMLElement>(`[data-slot="${j}"]`)?.focus();
      return;
    }
    if (!store.editing || !chain) return;
    if (dir && e.shiftKey) {
      e.preventDefault();
      if (locked(i)) { store.notice = LOCKED_NOTICE; return; }
      const to = neighbourSlot(chain, i, dir);
      if (to === null) return;
      if (await store.moveBlock(i, to)) { await tick(); document.querySelector<HTMLElement>(`[data-slot="${to}"]`)?.focus(); }
    } else if (e.key === "Delete" || e.key === "Backspace") {
      e.preventDefault();
      if (locked(i)) { store.notice = LOCKED_NOTICE; return; }
      void store.removeBlock(i);
    }
  }
  // Right-click (or long-press on touch) opens a menu of the actions that otherwise need a shortcut or a drag.
  let menu = $state<{ x: number; y: number; slot: number } | null>(null);
  let pressTimer: ReturnType<typeof setTimeout> | undefined;
  let menuOpenedAt = 0;
  function openMenu(x: number, y: number, slot: number) {
    cancelClose();
    menuOpenedAt = Date.now();
    menu = { x: Math.min(x, window.innerWidth - 200), y: Math.min(y, window.innerHeight - 190), slot };
  }
  function ctxMenu(e: MouseEvent, slot: number) { e.preventDefault(); openMenu(e.clientX, e.clientY, slot); }
  // Touch drag. A webview does not start an HTML drag from a finger (or from the iOS simulator's mouse), so a touch
  // press that is held for LIFT_MS lifts the block and a pointer-driven drag takes over: the same drop targets and
  // store calls as the mouse drag, found by hit-testing under the finger. Released without moving, the lift becomes
  // the block menu. A block that cannot be dragged (locked, or editing is off) opens its menu after MENU_MS instead.
  const LIFT_MS = 380, MENU_MS = 550, MOVE_PX = 10;
  let touch: { id: number; slot: number; x: number; y: number; moved: boolean; ghost: HTMLElement | null; dx: number; dy: number } | null = null;
  function pressStart(e: PointerEvent, slot: number) {
    if (e.pointerType !== "touch") return;
    clearTimeout(pressTimer);
    const x = e.clientX, y = e.clientY, id = e.pointerId, el = e.currentTarget as HTMLElement;
    // iPadOS would lift a draggable element itself and cancel the pointer: a finger is handled below instead.
    el.draggable = false; pressEl = el;
    if (store.editing && !locked(slot) && chain) {
      pressTimer = setTimeout(() => {
        const r = el.getBoundingClientRect();
        const g = el.cloneNode(true) as HTMLElement;
        g.removeAttribute("data-testid"); g.classList.remove("drag");
        Object.assign(g.style, { position: "fixed", left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px`, margin: "0", pointerEvents: "none", zIndex: "50", opacity: "0.92", transform: "scale(1.06)", background: "var(--color-surface)", borderRadius: "14px" });
        document.body.appendChild(g);
        touch = { id, slot, x, y, moved: false, ghost: g, dx: r.width / 2, dy: r.height / 2 };
        dragFrom = slot; armed = true;
      }, LIFT_MS);
    } else {
      pressTimer = setTimeout(() => openMenu(x, y, slot), MENU_MS);
    }
  }
  let pressEl: HTMLElement | null = null;
  let lastLift = 0;
  const restoreDraggable = () => { if (pressEl) { pressEl.draggable = store.editing; pressEl = null; } };
  const pressEnd = () => { clearTimeout(pressTimer); };
  function touchTarget(x: number, y: number) {
    const el = document.elementFromPoint(x, y);
    if (!el) return null;
    const lane = el.closest<HTMLElement>("[data-after]");
    if (lane) return { kind: "lane" as const, n: Number(lane.dataset.after) };
    if (el.closest("[data-drop-bin]")) return { kind: "bin" as const };
    const wire = el.closest<HTMLElement>("[data-wire]");
    if (wire) return { kind: "wire" as const, n: Number(wire.dataset.wire) };
    const slot = el.closest<HTMLElement>("[data-drop-slot]");
    if (slot) return { kind: "slot" as const, n: Number(slot.dataset.dropSlot) };
    return null;
  }
  function touchMove(e: PointerEvent) {
    if (!touch || e.pointerId !== touch.id) return;
    if (!touch.moved && Math.hypot(e.clientX - touch.x, e.clientY - touch.y) < MOVE_PX) return;
    touch.moved = true;
    if (touch.ghost) { touch.ghost.style.left = `${e.clientX - touch.dx}px`; touch.ghost.style.top = `${e.clientY - touch.dy}px`; }
    over = null; overBlock = null; overLane = null; overWire = null; overBin = false;
    const t = touchTarget(e.clientX, e.clientY);
    if (!t) return;
    if (t.kind === "lane") overLane = t.n;
    else if (t.kind === "bin") overBin = true;
    else if (t.kind === "wire") overWire = t.n;
    else if (dropOnBlock(t.n)) { if (t.n !== dragFrom && !locked(t.n)) overBlock = t.n; }
    else if (!locked(t.n)) over = t.n;
  }
  function touchEnd(e: PointerEvent, cancelled = false) {
    clearTimeout(pressTimer);
    restoreDraggable();
    if (!touch || e.pointerId !== touch.id) return;
    const t = touch, from = t.slot;
    touch = null;
    lastLift = Date.now();
    t.ghost?.remove();
    const target = !cancelled && t.moved ? touchTarget(e.clientX, e.clientY) : null;
    const wasMoved = t.moved;
    endDrag();
    if (cancelled) return;
    if (!wasMoved) { openMenu(e.clientX, e.clientY, from); return; }
    if (!target) return;
    if (target.kind === "lane") void store.parallelLane(from, target.n);
    else if (target.kind === "bin") void store.removeBlock(from);
    else if (target.kind === "wire") void store.moveToWire(from, target.n);
    else if (dropOnBlock(target.n)) { if (target.n !== from && !locked(target.n)) void store.swapBlocks(from, target.n); }
    else if (!locked(target.n)) void store.moveBlock(from, target.n);
  }
  onMount(() => {
    const up = (e: PointerEvent) => touchEnd(e);
    const cancel = (e: PointerEvent) => touchEnd(e, true);
    // Must be non-passive: once a block is lifted, the finger moves the block and must not scroll the page.
    const block = (e: TouchEvent) => { if (touch) e.preventDefault(); };
    window.addEventListener("pointermove", touchMove);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("touchmove", block, { passive: false });
    return () => {
      window.removeEventListener("pointermove", touchMove);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("touchmove", block);
      touch?.ghost?.remove();
    };
  });
  const closeMenu = () => (menu = null);
  // Lifting the finger after a long-press clicks the scrim that just appeared under it; that must not close the menu.
  const scrimClick = () => { if (Date.now() - menuOpenedAt > 400) closeMenu(); };
  function menuDo(act: "toggle" | "edit" | "remove" | "add" | "replace" | "unlock" | "parallel" | "series") {
    const m = menu;
    menu = null;
    if (!m) return;
    const path = slots[m.slot]?.path;
    if (act === "unlock") store.setEditing(true);
    else if (act === "add") { replacing = false; openPicker(m.slot); }
    else if (act === "replace") { replacing = true; openPicker(m.slot); }
    else if (!path) return;
    else if (act === "parallel" || act === "series") void store.setLink(m.slot, act === "parallel");
    else if (act === "edit") store.select(path);
    else if (act === "toggle") store.toggleBlock(path);
    else if (act === "remove") void store.removeBlock(m.slot);
  }
  // WebKit does not focus a button when it is clicked, so after a click the arrow keys arrive at the page, not at a
  // tile. With nothing else focused (or focus inside the chain), they act on the selected block as if it had focus.
  function menuKey(e: KeyboardEvent) {
    if (e.key === "Escape") closeMenu();
    if ((e.key !== "ArrowLeft" && e.key !== "ArrowRight") || e.defaultPrevented || menu || picker !== null) return;
    const t = e.target as HTMLElement | null;
    if (t && t !== document.body && !t.closest?.(".chain")) return;
    const i = store.selected ? slots.findIndex((s) => s.path === store.selected) : -1;
    if (i >= 0) void key(e, i);
  }
  function openPicker(i: number) {
    if (store.requireEditing("add effects")) picker = i;
  }
</script>

<section aria-label="Signal chain" class="chain" data-testid="chain">
  <div class="cap">
    <span>Signal chain</span>
    {#if chain && hasSpecialRouting(chain)}<span class="special" data-testid="special-routing" title="This chain uses routing the app does not understand. It is kept as is and cannot be edited here.">special routing</span>{/if}
    {#if dragFrom !== null}
      <div class="trash" data-drop-bin role="region" aria-label="Drop here to remove the block" data-testid="trash" class:hot={overBin} ondragover={(e) => { e.preventDefault(); hover({ bin: true }); }} ondragleave={leave} ondrop={dropTrash}>
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" /></svg>
        Drop here to remove from chain
      </div>
    {/if}
  </div>
  {#snippet slotCell(i: number, col: number, row: number)}
    {@const path = slots[i]?.path}
    <div class="slot" data-drop-slot={i} class:over={over === i && dragFrom !== i} class:overblock={overBlock === i && dragFrom !== i} ondragleave={leave} style="grid-column: {col}; grid-row: {row}" role="presentation" ondragover={(e) => dragOver(e, i)} ondrop={(e) => drop(e, i)} data-testid="slot-drop">
      {#if path}
        {@const state = on(path)}
        {@const n = name(path)}
        <button class="blk" class:sel={store.selected === path} class:off={state !== true} class:drag={armed && dragFrom === i} data-testid="chain-slot" data-slot={i} data-cat={blockCategory(path)}
          style="--cat: var(--cat-{blockCategory(path)})"
          aria-pressed={store.selected === path} aria-label={n} aria-keyshortcuts="ArrowLeft ArrowRight Shift+ArrowLeft Shift+ArrowRight Delete B Shift+Enter" title="Double-click to turn on or off (keyboard: B or Shift+Enter)"
          draggable={store.editing && !locked(i)} ondragstart={(e) => dragStart(e, i)} ondragend={endDrag}
          oncontextmenu={(e) => ctxMenu(e, i)} onpointerdown={(e) => pressStart(e, i)} onpointercancel={pressEnd} onpointerleave={() => { if (!touch) pressEnd(); }}
          onkeydown={(e) => key(e, i)} ondblclick={() => tileDblClick(i)} onpointerup={(e) => { pressEnd(); tilePointerUp(e, i); }} onclick={() => pick(path)}>
          <span class="tile" style="width: {T}px; height: {T}px; border-radius: {Math.round(T * 0.26)}px">
            <svg width={Math.round(T * 0.42)} height={Math.round(T * 0.42)} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d={blockIcon(n) ?? GENERIC_ICON} /></svg>
            <i class="led" class:on={state === true}></i>
            {#if locked(i)}<svg class="lock" width="24" height="24" viewBox="0 0 24 24" fill="currentColor" role="img" aria-label="Locked in place"><rect x="4" y="10" width="16" height="11" rx="2.5" /><path d="M8 10V8a4 4 0 0 1 8 0v2" fill="none" stroke="currentColor" stroke-width="2.4" /></svg>{/if}
          </span>
          <span class="txt"><span class="nm">{n}</span></span>
        </button>
      {:else}
        <button type="button" class="empty" style="width: {T}px; height: {T}px; border-radius: {Math.round(T * 0.26)}px" data-testid="empty-slot" data-slot={i} oncontextmenu={(e) => ctxMenu(e, i)} aria-label="Add a block to empty slot {i + 1}" disabled={locked(i)} onclick={() => openPicker(i)}></button>
      {/if}
    </div>
  {/snippet}
  <div class="scrollx">
    {#if chain}
      <div class="grid" role="group" aria-label="Signal flow, left to right" data-lines={lines.length}
        style="--tile: {T}px; padding-bottom: {slotRoom}px; grid-template-columns: 44px repeat({perLine}, minmax(0, 1fr)) 44px; grid-template-rows: {rowPlan.rows.map((h) => h + 'px').join(' ')}; min-width: {perLine * (viewport.phone ? 80 : 120) + 88}px; --cy: {cy}px; --pad: {pad}px; --row: {rowH}px; --mid: {MID}px; --gr: {GR}px">
        <!-- the wire loops round between lines -->
        {#each lines as _, k (k)}
          <div class="w s" style="grid-column: {k === 0 ? 1 : 2} / {k === lines.length - 1 ? outCol : RC}; grid-row: {rowPlan.start[k]}"></div>
          {#if k === lines.length - 1}
            <div class="w s" style="grid-column: {outCol}; grid-row: {rowPlan.start[k]}; margin-right: 50%"></div>
          {:else}
            <div class="loop a1" style="grid-column: {RC}; grid-row: {rowPlan.start[k]} / {rowPlan.start[k] + rowPlan.n[k]}; height: {rowPlan.n[k] * rowH - cy}px"></div>
            <div class="loop a2" style="grid-column: {RC}; grid-row: {rowPlan.gap[k]}"></div>
            <div class="w s" style="grid-column: 2 / {RC}; grid-row: {rowPlan.gap[k]}; margin-top: {MID - 2}px"></div>
            <div class="loop b1" style="grid-column: 1; grid-row: {rowPlan.gap[k]}"></div>
            <div class="loop b2" style="grid-column: 1; grid-row: {rowPlan.start[k + 1]}"></div>
          {/if}
        {/each}
        <div class="io" style="grid-column: 1; grid-row: {rowPlan.start[0]}" data-testid="pill-in" title="Inputs 1 and 2: one stereo pair. With one jack plugged in, the pedal feeds it to both."><small>IN</small><span>1·2</span><span class="jacks" aria-hidden="true"><i class:on={inputs[0]} data-testid="in-dot-1"></i><i class:on={inputs[1]} data-testid="in-dot-2"></i></span></div>
        <div class="io out" class:sel={store.selected === MASTER} role="button" tabindex="0" aria-label="Master: outputs 1 and 2, volume and Global EQ" aria-pressed={store.selected === MASTER}
          style="grid-column: {outCol}; grid-row: {rowPlan.start[lines.length - 1]}" data-testid="pill-out" title="Outputs 1 and 2 (one stereo pair). Opens Master: volume, tempo and Global EQ."
          onclick={() => pick(MASTER)} onkeydown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pick(MASTER); } }}><small>OUT</small><span>1·2</span></div>
        {#each placedItems as p (p.q)}
          {#if p.it.slots.length > 1}
            <!-- a parallel group: the blocks stack, with a bar each side joining their wires -->
            <div class="group" role="group" aria-label={groupLabel(p.it.slots)} data-testid="parallel-group" data-slots={p.it.slots.join(",")} style="grid-column: {p.col}; grid-row: {p.row} / span {p.it.slots.length}; --lanes: {p.it.slots.length}"></div>
            {#each p.it.slots.slice(1) as _, li (li)}
              <div class="w lane" style="grid-column: {p.col}; grid-row: {p.row + li + 1}"></div>
            {/each}
          {/if}
          {#each p.it.slots as s, li (s)}
            {@render slotCell(s, p.col, p.row + li)}
          {/each}
          {#if dragFrom !== null && slots[p.it.slots[0]]?.path && !p.it.slots.includes(dragFrom)}
            {@const last = p.it.slots[p.it.slots.length - 1]}
            <!-- the open slot: dropping here makes the dragged block a new parallel lane after this block -->
            <div class="laneslot" style="grid-column: {p.col}; grid-row: {p.row + p.it.slots.length - 1}; margin-top: {pad + T + 22}px" role="presentation">
              <div class="pslot" class:hot={overLane === last} data-testid="parallel-slot" data-after={last} aria-label="Run in parallel" style="width: {T}px; height: {T}px; border-radius: {Math.round(T * 0.26)}px"
                role="presentation" ondragover={(e) => laneOver(e, last)} ondragleave={leave} ondrop={(e) => laneDrop(e, last)}>
                <svg width={Math.round(T * 0.42)} height={Math.round(T * 0.42)} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
              </div>
            </div>
          {/if}
        {/each}
        {#each wires as w, wi (wi)}
          <button type="button" class="plus" class:dragging={armed} class:drop={overWire === w.k} tabindex="-1" aria-hidden={dragFrom === null} data-testid="wire-add" data-wire={w.k} style="grid-column: {w.col}; grid-row: {w.row}" aria-label={wireLabel(w.k)}
            ondragover={(e) => wireOver(e, w.k)} ondragleave={leave} ondrop={(e) => wireDrop(e, w.k)} onclick={() => openWire(w.k)}></button>
        {/each}
      </div>
    {/if}
  </div>
  <p class="hint">Double-click a block (or press B) to turn it on or off. Right-click a block for more (including running it in parallel with the next block), drag it onto another block to swap them, to the dashed + slot under a block to run them in parallel, between two blocks (the dashed guides) to move it there, or to the bin at the top to remove it. Locked blocks (Amp, Delay, Reverb) stay in their slots.</p>
</section>
<svelte:window onkeydown={menuKey} onscroll={closeMenu} onresize={closeMenu} />
{#if menu}
  {@const mpath = slots[menu.slot]?.path}
  {@const mlocked = locked(menu.slot)}
  <div class="scrim" role="presentation" onclick={scrimClick} oncontextmenu={(e) => { e.preventDefault(); closeMenu(); }}></div>
  <div class="menu" role="menu" aria-label={mpath ? `${name(mpath)} actions` : "Empty slot actions"} data-testid="chain-menu" style="left: {menu.x}px; top: {menu.y}px">
    {#if !store.editing}
      <button type="button" role="menuitem" data-testid="menu-unlock" onclick={() => menuDo("unlock")}>Unlock editing</button>
    {/if}
    {#if mpath}
      <button type="button" role="menuitem" data-testid="menu-edit" onclick={() => menuDo("edit")}>Edit</button>
      <button type="button" role="menuitem" data-testid="menu-replace" disabled={!store.editing || mlocked} onclick={() => menuDo("replace")}>Replace…</button>
      <button type="button" role="menuitem" data-testid="menu-toggle" disabled={!store.editing} onclick={() => menuDo("toggle")}>{on(mpath) === true ? "Turn off" : "Turn on"}</button>
      {#if linkAfter(menu.slot) === "s"}
        <button type="button" role="menuitem" data-testid="menu-parallel" disabled={!store.editing} onclick={() => menuDo("parallel")}>Run in parallel with next</button>
      {:else if linkAfter(menu.slot) === "p"}
        <button type="button" role="menuitem" data-testid="menu-series" disabled={!store.editing} onclick={() => menuDo("series")}>Run in series with next</button>
      {/if}
      <button type="button" role="menuitem" data-testid="menu-remove" class="danger" disabled={!store.editing || mlocked} onclick={() => menuDo("remove")}>Remove</button>
      {#if mlocked}<p class="note">Locked in place</p>{/if}
    {:else}
      <button type="button" role="menuitem" data-testid="menu-add" disabled={!store.editing} onclick={() => menuDo("add")}>Add effect…</button>
    {/if}
  </div>
{/if}
{#if picker !== null}<AddEffect slot={picker} replace={replacing} onclose={() => { picker = null; replacing = false; }} />{/if}
{#if wirePicker !== null}<AddEffect slot={Math.min(wirePicker, 13)} wire={wirePicker} onclose={() => (wirePicker = null)} />{/if}

<style>
  /* shrinks (and scrolls) when the editor below grows upwards */
  .chain { -webkit-user-select: none; user-select: none; -webkit-touch-callout: none; flex: 0 1 auto; min-height: 0; overflow-y: auto; padding: 22px 28px 0; }
  .cap { min-height: 32px; display: flex; align-items: center; gap: 16px; font-size: 11px; font-weight: 600; color: var(--muted); margin: 0 0 8px 4px; }
  .special { margin-left: 8px; padding: 1px 8px; border-radius: 99px; background: var(--fill); color: var(--color-warning); font-weight: 500; }
  .scrollx { overflow-x: auto; padding-bottom: 6px; }
  /* the open Parallel slot is a tile-sized box under a block: the last line needs room for it below its row */
  .grid { display: grid; position: relative; }
  .w { align-self: start; margin-top: var(--cy); height: 0; border-top: 2px solid var(--color-text-tertiary); }
  /* the wire loop: right, down, back left along the gap row, down into the next line */
  .loop { align-self: start; border-color: var(--color-text-tertiary); border-style: solid; border-width: 0; }
  .loop.a1 { margin-top: var(--cy); margin-right: 50%; border-top-width: 2px; border-right-width: 2px; border-top-right-radius: 16px; }
  .loop.a2 { margin-right: 50%; height: var(--mid); border-right-width: 2px; border-bottom-width: 2px; border-bottom-right-radius: 16px; }
  .loop.b1 { margin-left: 50%; margin-top: calc(var(--mid) - 2px); height: calc(var(--gr) - var(--mid) + 2px); border-left-width: 2px; border-top-width: 2px; border-top-left-radius: 16px; }
  .loop.b2 { margin-left: 50%; height: calc(var(--cy) + 2px); border-left-width: 2px; border-bottom-width: 2px; border-bottom-left-radius: 16px; }
  /* a parallel group: bars inset from the column borders (so the wire's + stays clear), a split dot before and a join dot after */
  .group { position: relative; pointer-events: none; }
  .group::before, .group::after { content: ""; position: absolute; top: var(--cy); height: calc((var(--lanes) - 1) * var(--row)); width: 2px; background: var(--color-text-tertiary); }
  .group::before { left: 10px; }
  .group::after { right: 10px; }
  .w.lane { margin-inline: 10px; }
  .io { align-self: start; justify-self: center; margin-top: calc(var(--cy) - 30px); width: 44px; height: 60px; border-radius: 12px; background: var(--color-surface); border: 1px solid var(--color-track); display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 1px; font-size: 14px; font-weight: 700; z-index: 1; }
  .io.out { cursor: pointer; }
  .io.out.sel { border-color: var(--color-accent); }
  .io small { font-size: 10px; color: var(--muted); font-weight: 600; }
  .jacks { display: flex; gap: 4px; margin-top: 2px; }
  .jacks i { width: 5px; height: 5px; border-radius: 50%; background: var(--color-track); }
  .jacks i.on { background: var(--color-success); }
  .slot { align-self: start; justify-self: center; margin-top: var(--pad); z-index: 1; min-width: 0; max-width: 100%; border-radius: var(--radius-tile); }
  /* dropping a block onto another one swaps them */
  .slot.overblock { outline: 2px solid var(--color-accent); outline-offset: 4px; }
  /* the open slot under a block while dragging: drop here to run the dragged block in parallel with it */
  .laneslot { align-self: start; justify-self: center; z-index: 2; }
  .pslot > *, .trash > * { pointer-events: none; }
  .pslot { box-sizing: border-box; display: grid; place-items: center; border: 1.5px dashed var(--color-accent); background: color-mix(in srgb, var(--color-accent) 8%, transparent); color: var(--color-accent); }
  .pslot.hot { background: color-mix(in srgb, var(--color-accent) 30%, transparent); border-style: solid; }
  .slot.over { box-shadow: -4px 0 0 0 var(--color-accent); }
  .blk { display: flex; flex-direction: column; align-items: center; gap: 6px; padding: 0; max-width: 100%; color: inherit; }
  .tile { position: relative; box-sizing: border-box; display: grid; place-items: center; background: color-mix(in srgb, var(--cat) 24%, var(--color-surface)); color: var(--cat); border: 2px solid var(--cat); box-shadow: 0 0 14px color-mix(in srgb, var(--cat) 33%, transparent); }
  .blk.off .tile { background: var(--color-surface); color: var(--color-text-tertiary); border-color: var(--color-track); box-shadow: none; }
  .blk.sel .tile { background: var(--color-separator); outline: 3px solid var(--color-accent); outline-offset: 3px; }
  .blk.drag { opacity: 0.35; }
  .led { position: absolute; right: 7px; top: 7px; width: 6px; height: 6px; border-radius: 50%; background: var(--color-text-tertiary); }
  .led.on { background: var(--color-success); }
  .lock { position: absolute; left: -9px; top: -9px; box-sizing: border-box; padding: 5px; border-radius: 50%; background: var(--color-separator); border: 1.5px solid var(--color-text-tertiary); color: var(--color-text); z-index: 2; }
  .txt { display: flex; flex-direction: column; align-items: center; gap: 1px; max-width: 100%; min-height: 18px; }
  .nm { font-size: 12px; line-height: 1.15; font-weight: 600; text-align: center; }
  .blk.off .nm { color: var(--muted); }
  .empty { border: 1.5px dashed var(--color-track); background: transparent; padding: 0; }
  .empty:hover:not(:disabled) { background: var(--fill); }
  .plus { justify-self: end; align-self: start; margin-top: calc(var(--cy) - 16px); margin-right: -16px; width: 32px; height: 32px; padding: 0; border-radius: 50%; border: 1px solid var(--color-track); background: var(--color-separator); color: var(--muted); font-size: 22px; line-height: 1; z-index: 2; }
  .blk { position: relative; -webkit-user-select: none; user-select: none; -webkit-touch-callout: none; }
  /* never drawn: while a block is dragged the wires are still invisible drop targets to insert between blocks */
  .plus { opacity: 0; }
  .plus:not(.dragging) { pointer-events: none; }
  /* while a block is dragged every wire is a tall strip between two blocks (a dashed guide): drop here to insert there */
  .plus.dragging { position: relative; opacity: 1; --sw: min(80px, calc(100% - var(--tile) + 14px)); width: var(--sw); height: calc(var(--tile) + 44px); margin-top: calc(var(--cy) - (var(--tile) + 44px) / 2); margin-right: calc(var(--sw) / -2); border: 0; border-radius: 18px; background: transparent; }
  .plus.dragging::before { content: ""; position: absolute; left: 50%; top: 6px; bottom: 6px; margin-left: -1px; border-left: 2px dashed color-mix(in srgb, var(--color-accent) 55%, transparent); }
  /* the insertion marker: a bar on the wire the dragged block would be inserted into */
  .plus.drop::before { display: none; }
  .plus.drop { opacity: 1; width: 8px; height: var(--tile); margin-top: calc(var(--cy) - var(--tile) / 2); margin-right: -4px; border: 0; border-radius: 4px; background: var(--color-accent); transform: none; }
  .scrim { position: fixed; inset: 0; z-index: 40; }
  .menu { position: fixed; z-index: 41; min-width: 176px; padding: 6px; border-radius: 12px; background: var(--color-separator); border: 1px solid var(--color-track); box-shadow: 0 10px 30px rgba(0, 0, 0, 0.45); display: flex; flex-direction: column; }
  .menu button { text-align: left; min-height: 40px; padding: 0 12px; border: 0; border-radius: 8px; background: transparent; color: inherit; font: inherit; font-size: 14px; }
  .menu button:hover:not(:disabled) { background: var(--fill); }
  .menu button:disabled { color: var(--color-text-tertiary); }
  .menu .danger:not(:disabled) { color: var(--color-danger); }
  .menu .note { margin: 2px 12px 6px; font-size: 11px; color: var(--muted); }
  .hint { font-size: 11px; color: var(--color-text-tertiary); margin: 4px 4px 0; }
  .trash { transition: background 0.1s, transform 0.1s; }
  .trash.hot { background: var(--color-danger); color: var(--color-white); border-style: solid; transform: scale(1.06); }
  .trash { margin-left: auto; padding: 0 14px; height: 32px; border-radius: var(--radius-tile); border: 1.5px dashed var(--color-danger); background: color-mix(in srgb, var(--color-danger) 12%, transparent); color: var(--color-danger); display: flex; align-items: center; justify-content: center; gap: 8px; font-size: 13px; font-weight: 500; }
  @media (max-width: 899px) { .chain { padding: 16px 16px 0; } }
</style>
