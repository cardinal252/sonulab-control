<script lang="ts">
  let { on, label, disabled = false, onchange, testid }: { on: boolean; label: string; disabled?: boolean; onchange: (next: boolean) => void; testid?: string } = $props();
</script>

<button type="button" role="switch" class="hit" aria-checked={on} aria-label={label} {disabled} data-testid={testid} onclick={() => onchange(!on)}>
  <span class="sw" class:on><span class="knob"></span></span>
</button>

<style>
  .hit { width: 60px; height: var(--size-touch); display: grid; place-items: center; flex: none; }
  .sw { width: 51px; height: 31px; border-radius: 16px; background: var(--color-track); position: relative; display: block; transition: background 0.15s; }
  .sw.on { background: var(--color-success); }
  .knob { position: absolute; top: 2px; left: 2px; width: 27px; height: 27px; border-radius: 50%; background: var(--color-white); box-shadow: 0 2px 4px rgba(0, 0, 0, 0.3); transition: transform 0.15s; }
  .sw.on .knob { transform: translateX(20px); }
</style>
