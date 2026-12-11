// Tracks the layout tier, matching design/tokens.json breakpoints: narrow <900px, wide >=1200px.
const NARROW = "(max-width: 899px)";
const WIDE = "(min-width: 1200px)";
const ROOMY = "(min-width: 1360px)";
const PHONE = "(max-width: 599px)";

class Viewport {
  narrow = $state(false);
  wide = $state(false);
  /** Room for the master cluster and level meters in the title bar (>=1360px); below that they sit in the bottom bar or are dropped. */
  roomy = $state(false);
  /** Phone width (iPhone portrait): only used to tighten spacing; tablets and desktops never match. */
  phone = $state(false);
  constructor() {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const n = window.matchMedia(NARROW);
    const w = window.matchMedia(WIDE);
    this.narrow = n.matches;
    this.wide = w.matches;
    const r = window.matchMedia(ROOMY);
    this.roomy = r.matches;
    r.addEventListener?.("change", (e) => (this.roomy = e.matches));
    const p = window.matchMedia(PHONE);
    this.phone = p.matches;
    p.addEventListener?.("change", (e) => (this.phone = e.matches));
    n.addEventListener?.("change", (e) => (this.narrow = e.matches));
    w.addEventListener?.("change", (e) => (this.wide = e.matches));
  }
}
export const viewport = new Viewport();
