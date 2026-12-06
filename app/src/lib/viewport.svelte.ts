// Tracks the layout tier, matching design/tokens.json breakpoints: narrow <900px, wide >=1200px.
const NARROW = "(max-width: 899px)";
const WIDE = "(min-width: 1200px)";
const PHONE = "(max-width: 599px)";

class Viewport {
  narrow = $state(false);
  wide = $state(false);
  /** Phone width (iPhone portrait): only used to tighten spacing; tablets and desktops never match. */
  phone = $state(false);
  constructor() {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const n = window.matchMedia(NARROW);
    const w = window.matchMedia(WIDE);
    this.narrow = n.matches;
    this.wide = w.matches;
    const p = window.matchMedia(PHONE);
    this.phone = p.matches;
    p.addEventListener?.("change", (e) => (this.phone = e.matches));
    n.addEventListener?.("change", (e) => (this.narrow = e.matches));
    w.addEventListener?.("change", (e) => (this.wide = e.matches));
  }
}
export const viewport = new Viewport();
