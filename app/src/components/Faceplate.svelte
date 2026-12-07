<script lang="ts">
  import { t } from "../lib/i18n.svelte";
  // Faceplate control style: the block drawn as an amp (British head and cab, Cali head and cab, American
  // combo) or a stompbox in its chain colour. Fake brands on purpose. Design: design/AmpFace.dc.html, design/EffectFace.dc.html.
  import { store } from "../lib/store.svelte";
  import type { Face } from "../lib/faceplates";
  import FaceKnob from "./FaceKnob.svelte";
  import FaceFader from "./FaceFader.svelte";
  let { face, power, on, testid = "faceplate" }: { face: Face; power: string | null; on: boolean | null; testid?: string } = $props();
  const nodes = $derived.by(() => { void store.rev; return face.knobs.flatMap((k) => { const n = store.tree?.get(k.path); return n ? [{ n, legend: k.legend }] : []; }); });
  const treadle = $derived.by(() => { void store.rev; return face.treadle ? store.tree?.get(face.treadle) ?? null : null; });
  const level = $derived.by(() => { void store.rev; return face.level ? store.tree?.get(face.level) ?? null : null; });
  const fam = $derived(face.family ?? "british");
  const look = $derived(fam === "british" ? "gold" : fam === "cali" ? "gloss" : "dome");
  const nums = $derived(fam === "british" ? "all" : fam === "cali" ? "ends" : "ten");
  const brand = $derived({ british: ["Britannia", "CLEAN · 100 WATT"], cali: ["SOL DORADO", "SUPER LEAD · CALI"], american: ["Fairmount", "BLACKLINE REVERB"] }[fam]);
  const jacks = $derived({ british: ["HIGH TREBLE", "LOW TREBLE"], cali: ["INPUT"], american: ["INPUT 1", "INPUT 2"] }[fam]);
  const toggle = () => { if (power && store.requireEditing("switch this block")) store.setValue(`${power}\\on_off`, on ? "OFF" : "ON"); };
</script>

{#if face.kind === "amp"}
  <div class="rig amp {fam}" data-testid={testid} data-face={fam} style="--cat: var(--cat-{face.cat})">
    {#if fam !== "american"}<div class="handle"></div>{:else}<div class="strap"></div>{/if}
    <div class="body">
      <div class="plate">
        <i class="screw tl"></i><i class="screw tr"></i><i class="screw bl"></i><i class="screw br"></i>
        <div class="logo"><span class="name">{brand[0]}</span><span class="sub">{brand[1]}</span></div>
        <div class="jacks">{#each jacks as j}<span class="jack"><span class="jl">{j}</span><span class="ring"><span class="hole"></span></span></span>{/each}</div>
        <div class="knobs">
          {#each nodes as k (k.n.path)}<FaceKnob node={k.n} legend={k.legend} {look} {nums} wrap={88} body={60} />{/each}
        </div>
        <div class="lamp"><span class="jl">POWER</span><span class="ring"><span class="gem" class:lit={on === true}></span></span></div>
      </div>
    </div>
    <div class="lower"><div class="cloth"></div>{#if fam === "american"}<span class="badge">Fairmount</span>{/if}</div>
  </div>
{:else if face.kind === "geq"}
  <div class="rig pedal geq" data-testid="faceplate" data-face="geq" style="--cat: var(--cat-{face.cat})">
    <i class="nub l"></i><i class="nub r"></i>
    <div class="box">
      <i class="screw tl"></i><i class="screw tr"></i><i class="screw bl"></i><i class="screw br"></i>
      <div class="head"><span class="gem" class:lit={on === true}></span><span class="tag">{face.tag}</span></div>
      <div class="faders">
        {#each nodes as k (k.n.path)}<FaceFader node={k.n} legend={k.legend} />{/each}
        {#if level}<div class="lvl"><FaceKnob node={level} legend="LEVEL" look="pedal" wrap={84} body={50} /></div>{/if}
      </div>
      <button type="button" class="foot" aria-label={t("editor.ctl.footswitch", { title: face.title })} aria-pressed={on === true} disabled={!store.editing || !power} onclick={toggle} data-testid="footswitch"><span class="dome"></span></button>
      <div class="plate-name">{face.title.toUpperCase()}</div>
    </div>
  </div>
{:else}
  <div class="rig pedal" class:wah={face.kind === "wah"} data-testid="faceplate" data-face={face.cat} style="--cat: var(--cat-{face.cat})">
    <i class="nub l"></i><i class="nub r"></i>
    <div class="box">
      <i class="screw tl"></i><i class="screw tr"></i><i class="screw bl"></i><i class="screw br"></i>
      <div class="head"><span class="gem" class:lit={on === true}></span><span class="tag">{face.tag}</span></div>
      <div class="grid" class:one={face.big} class:three={face.kind === "wah"}>
        {#each nodes as k, i (k.n.path)}
          <div class="cell" class:lone={nodes.length % 2 === 1 && i === nodes.length - 1 && nodes.length > 1 && face.kind !== "wah"}>
            <FaceKnob node={k.n} legend={k.legend} look="pedal" nums={face.big ? "all" : "none"} wrap={face.big ? 170 : face.kind === "wah" ? 66 : 84} body={face.big ? 86 : face.kind === "wah" ? 38 : 50} />
          </div>
        {/each}
      </div>
      {#if treadle}<div class="tread"><FaceKnob node={treadle} legend="POSITION" look="treadle" /></div>
      {:else}
        <button type="button" class="foot" aria-label={t("editor.ctl.footswitch", { title: face.title })} aria-pressed={on === true} disabled={!store.editing || !power} onclick={toggle} data-testid="footswitch"><span class="dome"></span></button>
      {/if}
      <div class="plate-name">{face.title.toUpperCase()}</div>
    </div>
  </div>
{/if}

<style>
  .rig { margin: 0 auto 8px; --face-ink: var(--amp-ink); color: var(--face-ink); }
  .screw { position: absolute; width: 9px; height: 9px; border-radius: 50%; background: radial-gradient(circle at 38% 32%, var(--amp-chromeHi), var(--amp-chrome) 52%, var(--amp-chromeLo)); box-shadow: 0 1px 1px rgba(0,0,0,.5); }
  .tl { left: 9px; top: 9px; } .tr { right: 9px; top: 9px; } .bl { left: 9px; bottom: 9px; } .br { right: 9px; bottom: 9px; }
  .gem { display: block; width: 20px; height: 20px; border-radius: 50%; background: radial-gradient(circle at 38% 30%, var(--amp-jewel), var(--amp-jewel) 55%, var(--amp-tolexLo)); box-shadow: inset 0 -2px 3px rgba(0,0,0,.45); opacity: .55; }
  .gem.lit { background: radial-gradient(circle at 38% 30%, var(--amp-jewelHi), var(--amp-jewel) 55%, var(--amp-tolexLo)); box-shadow: 0 0 16px 4px rgba(229,40,30,.55), inset 0 -2px 3px rgba(0,0,0,.45); opacity: 1; }
  .ring { display: grid; place-items: center; border-radius: 50%; background: radial-gradient(circle at 38% 32%, var(--amp-chromeHi), var(--amp-chrome) 52%, var(--amp-chromeLo)); box-shadow: 0 2px 3px rgba(0,0,0,.5); }

  /* ---- amp ---- */
  .amp { width: min(100%, 880px); display: flex; flex-direction: column; }
  .amp.british { --plate-bg: repeating-linear-gradient(90deg, rgba(255,255,255,.07) 0 1px, rgba(0,0,0,.05) 1px 3px), linear-gradient(180deg, var(--amp-goldHi), var(--amp-gold) 48%, var(--amp-goldLo)); --plate-edge: var(--amp-goldLo); --cloth: repeating-linear-gradient(45deg, rgba(210,174,85,.22) 0 2px, transparent 2px 5px), repeating-linear-gradient(-45deg, rgba(255,255,255,.07) 0 2px, transparent 2px 5px), var(--amp-grille); --piping: var(--amp-cream); }
  .amp.cali { --plate-bg: repeating-linear-gradient(90deg, rgba(255,255,255,.07) 0 1px, rgba(0,0,0,.05) 1px 3px), linear-gradient(180deg, var(--amp-silverHi), var(--amp-silver) 48%, var(--amp-silverLo)); --plate-edge: var(--amp-silverLo); --cloth: repeating-linear-gradient(45deg, rgba(255,255,255,.05) 0 2px, transparent 2px 5px), repeating-linear-gradient(-45deg, rgba(255,255,255,.05) 0 2px, transparent 2px 5px), var(--amp-grille); --piping: var(--amp-silver); }
  .amp.american { --plate-bg: linear-gradient(180deg, var(--amp-plateHi), var(--amp-plate) 22%, var(--amp-tolexLo)); --plate-edge: var(--amp-chrome); --face-ink: var(--amp-cream); }
  .handle { margin: 0 auto; width: 210px; height: 20px; border-radius: 10px 10px 0 0; background: linear-gradient(180deg, var(--amp-plateHi), var(--amp-tolexLo)); box-shadow: inset 0 1px 0 rgba(255,255,255,.2), 0 -1px 0 #000; }
  .strap { margin: 0 auto; width: 170px; height: 18px; border-radius: 9px 9px 0 0; background: linear-gradient(180deg, var(--amp-strapHi), var(--amp-strap) 50%, var(--amp-strapLo)); box-shadow: inset 0 1px 0 rgba(255,255,255,.25), 0 -1px 0 #000; }
  .body { padding: 12px 14px 14px; border-radius: 6px 6px 3px 3px; background: radial-gradient(rgba(255,255,255,.05) 1px, transparent 1.4px) 0 0/4px 4px, linear-gradient(180deg, var(--amp-tolexHi), var(--amp-tolex) 30%, var(--amp-tolexLo)); box-shadow: 0 16px 34px rgba(0,0,0,.55), inset 0 1px 0 rgba(255,255,255,.1); }
  .american .body { padding-bottom: 0; border-radius: 14px 14px 0 0; box-shadow: inset 0 1px 0 rgba(255,255,255,.1); }
  .plate { position: relative; min-height: 178px; box-sizing: border-box; padding: 14px 40px; display: flex; flex-wrap: wrap; align-items: center; justify-content: center; gap: 8px 14px; border-radius: 3px; background: var(--plate-bg); border: 1px solid var(--plate-edge); box-shadow: inset 0 1px 0 rgba(255,255,255,.5), 0 2px 4px rgba(0,0,0,.6); }
  .american .plate { min-height: 152px; border-width: 4px; box-shadow: inset 0 1px 0 rgba(255,255,255,.25), 0 2px 4px rgba(0,0,0,.6); gap: 12px; padding: 10px 34px; }
  .logo { order: 0; flex: none; width: 150px; display: flex; flex-direction: column; align-items: center; gap: 7px; }
  .british .name { padding: 6px 16px 9px; border-radius: 6px; background: var(--amp-tolexLo); color: var(--amp-cream); font: 400 31px/1 "Snell Roundhand", "Apple Chancery", "Brush Script MT", "Segoe Script", cursive; box-shadow: 0 1px 0 rgba(255,255,255,.3), inset 0 0 0 1px rgba(255,255,255,.12); }
  .cali .logo { align-items: flex-start; }
  .cali .name { font: 800 italic 21px/1 "Helvetica Neue", Helvetica, Arial, sans-serif; letter-spacing: .04em; }
  .american .logo { order: 3; width: 124px; align-items: flex-end; gap: 5px; }
  .american .name { font: 400 28px/1 "Snell Roundhand", "Apple Chancery", "Brush Script MT", "Segoe Script", cursive; color: var(--amp-chromeHi); text-shadow: 0 1px 2px #000; }
  .sub { font: 700 8.5px/1 "Helvetica Neue", Helvetica, Arial, sans-serif; letter-spacing: .16em; }
  .american .sub { color: var(--amp-chrome); }
  .jacks { order: 1; display: flex; gap: 12px; flex: none; }
  .american .jacks { order: 0; }
  .jack, .lamp { display: flex; flex-direction: column; align-items: center; gap: 5px; flex: none; }
  .lamp { order: 0; }
  .jl { font: 700 8px/1 "Helvetica Neue", Helvetica, Arial, sans-serif; letter-spacing: .1em; }
  .jack .ring { width: 26px; height: 26px; }
  .hole { width: 11px; height: 11px; border-radius: 50%; background: radial-gradient(circle at 50% 70%, var(--amp-tolex), var(--amp-tolexLo)); box-shadow: inset 0 1px 3px #000; }
  .lamp .ring { width: 30px; height: 30px; }
  .knobs { order: 2; flex: 1 1 440px; display: flex; flex-wrap: wrap; justify-content: space-between; }
  .lower { height: 170px; margin: 4px 12px 0; box-sizing: border-box; padding: 14px 14px 0; border-radius: 4px 4px 0 0; background: radial-gradient(rgba(255,255,255,.05) 1px, transparent 1.4px) 0 0/4px 4px, linear-gradient(180deg, var(--amp-tolexHi), var(--amp-tolex) 30%, var(--amp-tolexLo)); -webkit-mask-image: linear-gradient(#000 55%, transparent); mask-image: linear-gradient(#000 55%, transparent); }
  .cloth { height: 100%; box-sizing: border-box; border: 3px solid var(--piping); border-bottom: 0; border-radius: 3px 3px 0 0; background: var(--cloth); box-shadow: inset 0 3px 10px rgba(0,0,0,.7); }
  .american .lower { position: relative; height: 216px; margin: 0; padding: 12px 14px 14px; border-radius: 0 0 10px 10px; -webkit-mask-image: none; mask-image: none; box-shadow: 0 18px 34px rgba(0,0,0,.55); }
  .american .cloth { border: 2px solid var(--amp-tolexLo); border-radius: 2px; background: radial-gradient(circle, rgba(255,255,255,.55) 0 .8px, transparent 1.2px) 0 0/6px 6px, repeating-linear-gradient(0deg, rgba(0,0,0,.14) 0 1px, transparent 1px 3px), repeating-linear-gradient(90deg, rgba(0,0,0,.14) 0 1px, transparent 1px 3px), linear-gradient(160deg, var(--amp-sparkle), var(--amp-sparkleLo)); box-shadow: inset 0 2px 8px rgba(0,0,0,.45); }
  .badge { position: absolute; left: 34px; bottom: 30px; padding: 3px 10px 5px; border-radius: 3px; background: var(--amp-plate); box-shadow: 0 1px 3px rgba(0,0,0,.6), inset 0 0 0 1px var(--amp-chromeLo); font: 400 17px/1 "Snell Roundhand", "Apple Chancery", "Brush Script MT", "Segoe Script", cursive; color: var(--amp-chromeHi); }

  /* ---- pedal ---- */
  .pedal { position: relative; width: 232px; }
  .nub { position: absolute; top: 70px; width: 9px; height: 34px; border-radius: 2px; background: radial-gradient(circle at 38% 32%, var(--amp-chromeHi), var(--amp-chrome) 52%, var(--amp-chromeLo)); box-shadow: 0 2px 3px rgba(0,0,0,.5); }
  .nub.l { left: -7px; } .nub.r { right: -7px; }
  .box { position: relative; box-sizing: border-box; width: 232px; height: 410px; padding: 16px; border-radius: 10px; display: flex; flex-direction: column; gap: 6px;
    background: radial-gradient(rgba(0,0,0,.07) 1px, transparent 1.4px) 0 0/5px 5px, linear-gradient(180deg, rgba(255,255,255,.3), rgba(255,255,255,0) 28%, rgba(0,0,0,.2)), var(--cat);
    box-shadow: 0 16px 28px rgba(0,0,0,.55), inset 0 0 0 2px rgba(0,0,0,.28), inset 0 2px 0 rgba(255,255,255,.4); }
  .head { display: flex; justify-content: space-between; align-items: center; padding: 0 4px; height: 20px; }
  .head .gem { width: 12px; height: 12px; }
  .tag { font: 800 10px/1 "Helvetica Neue", Helvetica, Arial, sans-serif; letter-spacing: .2em; }
  .grid { flex: 1; display: grid; grid-template-columns: repeat(2, 1fr); align-content: center; justify-items: center; gap: 6px 0; }
  .grid.one { grid-template-columns: 1fr; }
  .grid.three { grid-template-columns: repeat(3, 1fr); flex: none; align-content: start; }
  .cell.lone { grid-column: 1 / -1; }
  .tread { flex: 1; display: flex; margin-top: 4px; }
  .foot { margin: auto auto 0; width: 66px; height: 66px; padding: 0; border: 0; border-radius: 50%; display: grid; place-items: center; cursor: pointer; background: radial-gradient(circle at 38% 32%, var(--amp-chromeHi), var(--amp-chrome) 52%, var(--amp-chromeLo)); box-shadow: 0 5px 8px rgba(0,0,0,.5); }
  .foot:disabled { cursor: default; }
  .foot:focus-visible { outline: 3px solid color-mix(in srgb, var(--color-accent) 60%, transparent); outline-offset: 3px; }
  .foot[aria-pressed="false"] .dome { transform: translateY(2px); }
  .dome { width: 44px; height: 44px; border-radius: 50%; background: radial-gradient(circle at 38% 30%, var(--amp-chromeHi), var(--amp-chrome) 60%, var(--amp-chromeLo)); box-shadow: inset 0 -3px 5px rgba(0,0,0,.35), 0 1px 2px rgba(0,0,0,.5); }
  .plate-name { text-align: center; font: 800 15px/1 "Helvetica Neue", Helvetica, Arial, sans-serif; letter-spacing: .16em; padding-top: 8px; }
  .pedal.geq { width: min(100%, 560px); }
  .geq .box { width: 100%; height: auto; }
  .faders { display: flex; flex-wrap: wrap; justify-content: center; align-items: flex-end; gap: 8px 6px; padding: 8px 0; }
  .lvl { margin-left: 10px; }
  .pedal :global(.legend) { font-size: 10px; }
  .pedal.wah :global(.legend) { font-size: 8.5px; }
  .pedal :global(.val) { padding: 2px 7px; font-size: 10px; }
</style>
