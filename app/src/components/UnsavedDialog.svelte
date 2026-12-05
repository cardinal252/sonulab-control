<script lang="ts">
  import { store } from "../lib/store.svelte";
  const p = $derived(store.prompt);
  let box = $state<HTMLDivElement>();
  const verbs = { switch: "switch", disconnect: "disconnect", reorder: "reorder", create: "create", quit: "quit" } as const;
  const what = $derived(
    !p ? "" : p.verb === "switch" ? `Switching to “${p.target}”` : p.verb === "disconnect" ? "Disconnecting" : p.verb === "quit" ? "Closing the app" : p.verb === "create" ? "Creating a blank preset" : "Reordering presets",
  );
  $effect(() => {
    if (p) queueMicrotask(() => (box?.querySelector<HTMLButtonElement>("[data-testid=unsaved-save]") ?? box?.querySelector<HTMLButtonElement>("[data-testid=unsaved-cancel]"))?.focus());
  });
  function key(e: KeyboardEvent) {
    if (e.key === "Escape") { e.preventDefault(); store.answerPrompt("cancel"); return; }
    if (e.key === "Tab" && box) {
      const b = [...box.querySelectorAll<HTMLButtonElement>("button")];
      const i = b.indexOf(document.activeElement as HTMLButtonElement);
      const next = b[(i + (e.shiftKey ? -1 : 1) + b.length) % b.length];
      e.preventDefault();
      next.focus();
    }
  }
</script>

{#if p}
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div class="scrim" onkeydown={key} data-testid="unsaved-scrim">
    <div class="dlg" bind:this={box} role="alertdialog" aria-modal="true" aria-labelledby="ud-title" aria-describedby="ud-body" data-testid="unsaved">
      <div id="ud-title" class="title">{p.live ? `“${p.preset}” has unsaved edits` : `Save changes to “${p.preset}”?`}</div>
      <div id="ud-body" class="body">
        {#if p.live}
          <span data-testid="unsaved-live">Unsaved edits will be lost.</span>
        {:else}
          You have unsaved changes on the pedal. {what} will discard them{p.canSave ? " if you don't save" : ""}.
        {/if}
        {#if !p.canSave && !p.live}<span class="note" data-testid="unsaved-note">Saving to the pedal isn't enabled yet.</span>{/if}
      </div>
      <div class="btns">
        {#if p.canSave}<button type="button" class="b primary" data-testid="unsaved-save" onclick={() => store.answerPrompt("save")}>Save and {verbs[p.verb]}</button>{/if}
        <button type="button" class="b danger" data-testid="unsaved-discard" onclick={() => store.answerPrompt("discard")}>{p.live ? "Discard" : `Discard changes and ${verbs[p.verb]}`}</button>
        <button type="button" class="b" data-testid="unsaved-cancel" onclick={() => store.answerPrompt("cancel")}>Cancel</button>
      </div>
    </div>
  </div>
{/if}

<style>
  .scrim { position: fixed; inset: 0; background: rgba(0, 0, 0, 0.5); z-index: 20; display: grid; place-items: center; }
  .dlg { width: min(400px, 92vw); padding: 22px 22px 16px; border-radius: 14px; background: var(--color-surface); border: 1px solid var(--color-track); box-shadow: 0 20px 60px rgba(0, 0, 0, 0.65); }
  .title { font-size: 17px; font-weight: 600; }
  .body { margin-top: 8px; color: var(--muted); line-height: 1.4; }
  .note { display: block; margin-top: 6px; color: var(--color-warning); }
  .btns { margin-top: 18px; display: flex; flex-direction: column; gap: 8px; }
  .b { height: var(--size-touch); border-radius: 10px; background: var(--fill); font-size: 15px; }
  .b.primary { background: var(--color-accent); color: var(--color-white); font-weight: 600; }
  .b.danger { color: var(--color-danger); }
</style>
