<script lang="ts">
  // The block editor's Templates menu: keep this effect's settings, or recall a saved template onto it.
  import { store } from "../lib/store.svelte";
  import { blockKind, templatesFor } from "../lib/blockTemplate";
  import { blockName } from "../lib/blocks";
  import { t } from "../lib/i18n.svelte";
  let { path }: { path: string } = $props();

  const kind = $derived.by(() => { void store.rev; return store.tree ? blockKind(store.tree, path) : null; });
  const mine = $derived(templatesFor(store.templates, kind));
  const blocked = $derived.by(() => { void store.rev; return store.templateBlocked(); });
  let open = $state(false);
  let saving = $state(false);
  let name = $state("");
  let withPower = $state(false);

  function startSave() {
    name = store.tree ? blockName(store.tree, path) : "";
    saving = true;
  }
  function save() {
    if (store.saveTemplate(path, name, withPower)) { saving = false; open = false; }
  }
  async function recall(id: string) {
    const e = store.templates.find((t) => t.id === id);
    open = false;
    if (e) await store.recallTemplate(e, path);
  }
</script>

<svelte:window onkeydown={(e) => { if (open && e.key === "Escape") { open = false; saving = false; } }} />
{#if kind && store.devMode}
  <div class="wrap">
    <button type="button" class="pill-btn" data-testid="tpl-menu" aria-haspopup="true" aria-expanded={open} onclick={() => { open = !open; saving = false; store.templateError = ""; }}>{t("library.tpMenu")}</button>
    {#if open}
      <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
      <div class="backdrop" onclick={() => { open = false; saving = false; }}></div>
      <div class="pop" role="menu" aria-label={t("library.tpMenuLabel")} data-testid="tpl-pop">
        {#if saving}
          <label class="row">{t("library.tpName")}
            <input type="text" maxlength="32" bind:value={name} data-testid="tpl-name" onkeydown={(e) => { if (e.key === "Enter") save(); }} />
          </label>
          <label class="row chk"><input type="checkbox" bind:checked={withPower} data-testid="tpl-power" /> {t("library.tpPower")}</label>
          {#if store.templateError}<p class="err" data-testid="tpl-error">{store.templateError}</p>{/if}
          <div class="row"><button type="button" class="pill-btn primary" data-testid="tpl-save" disabled={!name.trim()} onclick={save}>{t("library.save")}</button>
            <button type="button" class="pill-btn" onclick={() => (saving = false)}>{t("library.cancel")}</button></div>
        {:else}
          <button type="button" class="item" role="menuitem" data-testid="tpl-save-as" onclick={startSave}>{t("library.tpSaveAs")}</button>
          <div class="sep" role="separator"></div>
          {#if mine.length}
            {#each mine as e (e.id)}
              <button type="button" class="item" role="menuitem" data-testid="tpl-recall" disabled={!!blocked} title={blocked ?? t("library.tpRecall", { name: e.template.name })} onclick={() => recall(e.id)}>{e.template.name}</button>
            {/each}
          {:else}
            <p class="none">{t("library.tpNone")}</p>
          {/if}
          {#if blocked}<p class="none" data-testid="tpl-blocked">{blocked}</p>{/if}
        {/if}
      </div>
    {/if}
  </div>
{/if}

<style>
  .wrap { position: relative; margin-left: auto; }
  .backdrop { position: fixed; inset: 0; z-index: 20; }
  .pop { position: absolute; right: 0; top: 38px; z-index: 21; min-width: 220px; max-width: 300px; display: flex; flex-direction: column; gap: 4px; padding: 8px; border-radius: 12px; background: var(--color-separator); border: 1px solid var(--color-track); box-shadow: var(--shadow-popover, 0 14px 40px rgba(0, 0, 0, 0.6)); }
  .item { min-height: 36px; padding: 0 10px; border-radius: 8px; text-align: left; background: transparent; color: var(--color-text); font-size: 14px; }
  .item:hover:not(:disabled) { background: var(--fill); }
  .item:disabled { opacity: 0.45; }
  .sep { height: 1px; background: var(--color-track); margin: 2px 0; }
  .row { display: flex; align-items: center; gap: 8px; font-size: 13px; color: var(--muted); }
  .row input[type="text"] { flex: 1; min-width: 0; height: 34px; border-radius: 8px; padding: 0 10px; background: var(--fill); color: var(--color-text); border: 0; }
  .chk { gap: 6px; }
  .none { margin: 6px 8px; font-size: 13px; color: var(--muted); }
  .err { margin: 2px 0; font-size: 13px; color: var(--color-danger, #e5484d); }
</style>
