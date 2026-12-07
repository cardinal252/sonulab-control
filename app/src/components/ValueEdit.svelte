<script lang="ts">
  import { t } from "../lib/i18n.svelte";
  import { store } from "../lib/store.svelte";
  import { formatFloat, isEditable, type Node } from "../lib/model";
  import { defaultOf, externalClockActive, fieldText, limitRise, parseEntry, precision, stepValue, WheelAccumulator } from "../lib/valueedit";
  /**
   * The displayed value of a master/preset volume, level or tempo, editable in place: wheel over it (Cmd/Ctrl = finer),
   * right-click or Enter to type (Up/Down, Cmd+Up/Down for a tenth; Enter commits, Escape cancels), double-click to reset.
   */
  let { node, label, testid, text }: { node: Node; label: string; testid: string; text: string } = $props();
  let editing = $state(false);
  let draft = $state("");
  let error = $state("");
  const wheel = new WheelAccumulator();
  const current = () => Number(store.tree?.get(node.path)?.value ?? node.value);
  const allowed = (what: string) => {
    if (!isEditable(node)) return false;
    if (!store.requireEditing(what)) return false;
    if (externalClockActive(store.tree, node)) { store.notice = t("editor.ctl.externalClock"); return false; }
    return true;
  };
  /** Send a value, cutting big upward jumps in output level. */
  const send = (target: number) => {
    const { value, note } = limitRise(node, current(), target);
    if (note) store.notice = note;
    store.setValue(node.path, value);
  };
  const begin = () => {
    if (!allowed(`change ${label.toLowerCase()}`)) return;
    draft = fieldText(node); error = ""; editing = true;
  };
  const onWheel = (e: WheelEvent) => {
    if (editing || e.deltaY === 0) return;
    e.preventDefault(); // only while the pointer is over the value itself
    const n = wheel.add(e.deltaY, e.deltaMode);
    if (!n || !allowed(`change ${label.toLowerCase()}`)) return;
    let v = current();
    for (let i = 0; i < Math.abs(n); i++) v = stepValue(node, v, n > 0 ? 1 : -1, e.metaKey || e.ctrlKey);
    send(v);
  };
  const reset = () => {
    const d = defaultOf(node);
    if (d === null || !allowed(`reset ${label.toLowerCase()}`)) return;
    send(d);
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Enter") { e.preventDefault(); begin(); }
  };
  const onFieldKey = (e: KeyboardEvent) => {
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); editing = false; return; }
    if (e.key === "Enter") {
      e.preventDefault();
      const r = parseEntry(node, draft);
      if ("error" in r) { error = r.error; return; }
      editing = false;
      send(r.value);
      return;
    }
    if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      e.preventDefault();
      const r = parseEntry(node, draft.trim() === "" ? fieldText(node) : draft);
      const from = "value" in r ? r.value : current();
      const fine = e.metaKey || e.ctrlKey;
      const v = stepValue(node, from, e.key === "ArrowUp" ? 1 : -1, fine);
      draft = v.toFixed(Math.max(precision(node), draft.split(".")[1]?.length ?? 0, fine ? precision(node) + 1 : 0));
      error = "";
    }
  };
  const focusOnMount = (el: HTMLInputElement) => { el.focus(); el.select(); };
</script>

{#if editing}
  <span class="wrap">
    <input class="field" type="text" inputmode="decimal" bind:value={draft} use:focusOnMount onkeydown={onFieldKey}
      onblur={() => (editing = false)} oninput={() => (error = "")}
      aria-label={t("editor.ctl.valueOf", { label })} aria-invalid={error ? "true" : undefined} data-testid={`${testid}-input`} />
    {#if error}<span class="err" role="alert" data-testid={`${testid}-error`}>{error}</span>{/if}
  </span>
{:else}
  <span class="ve" role="spinbutton" tabindex="0" aria-label={t("editor.ctl.valueOf", { label })} aria-valuetext={text}
    aria-valuenow={current()} aria-valuemin={Number(node.meta.min ?? 0)} aria-valuemax={Number(node.meta.max ?? 1)}
    title={t("editor.ctl.valueTip")}
    data-testid={testid} onwheel={onWheel} oncontextmenu={(e) => { e.preventDefault(); begin(); }}
    ondblclick={reset} onkeydown={onKey}>{text}</span>
{/if}

<style>
  .ve { font-variant-numeric: tabular-nums; cursor: ns-resize; border-radius: 4px; padding: 2px 4px; margin: -2px -4px; }
  .ve:focus-visible { outline: 2px solid var(--color-accent); }
  .wrap { position: relative; display: inline-block; }
  .field { width: 60px; font: inherit; font-variant-numeric: tabular-nums; padding: 4px 6px; border-radius: 6px; border: 1px solid var(--color-accent); background: var(--color-surface); color: inherit; }
  .field[aria-invalid="true"] { border-color: var(--color-danger); }
  .err { position: absolute; left: 0; top: 100%; white-space: nowrap; font-size: 11px; color: var(--color-danger); z-index: 5; }
</style>
