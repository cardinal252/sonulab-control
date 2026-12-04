<script lang="ts">
  import { store } from "../lib/store.svelte";
  import Switch from "./Switch.svelte";
  let { path, on, name }: { path: string; on: boolean; name: string } = $props();
</script>

<Switch {on} label="{name} enabled" disabled={!store.editing} testid="power-switch"
  onchange={(next) => store.setValue(`${path}\\on_off`, next ? "ON" : "OFF")} />
