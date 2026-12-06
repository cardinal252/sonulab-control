<script lang="ts">
  let { options, value, label, disabled = false, onpick, text = (o: string) => o }: { options: string[]; value: unknown; label: string; disabled?: boolean; onpick: (o: string) => void; text?: (o: string) => string } = $props();
</script>

<div class="seg" role="group" aria-label={label}>
  {#each options as o}
    <button type="button" class:on={o === value} aria-pressed={o === value} {disabled} onclick={() => onpick(o)}>{text(o)}</button>
  {/each}
</div>

<style>
  .seg { flex: 1; display: flex; padding: 2px; border-radius: var(--radius-segment); background: var(--fill); min-width: 0; }
  button { flex: 1; min-height: 32px; border-radius: 7px; font-size: 13px; color: var(--color-text); min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  button.on { background: var(--color-text-tertiary); font-weight: 600; box-shadow: 0 1px 3px rgba(0, 0, 0, 0.4); }
  button:disabled { opacity: 1; }
  @media (pointer: coarse), (max-width: 899px) { button { min-height: 40px; } }
</style>
