// Remember which control had keyboard focus before a full-screen view replaces it, and put focus back afterwards.
// The old element is unmounted while the view is open, so it is found again by a selector, not by identity.
import { tick } from "svelte";

const esc = (s: string) => s.replace(/["\\]/g, "\\$&");

/** A selector that finds the element again after its view is rebuilt, or null when it has nothing stable to match. */
export function focusSelector(el: Element | null): string | null {
  if (!el || el === document.body || !(el instanceof HTMLElement)) return null;
  const tag = el.tagName.toLowerCase();
  const attr = (n: string) => { const v = el.getAttribute(n); return v ? `[${n}="${esc(v)}"]` : ""; };
  const slot = attr("data-slot");
  const stable = attr("data-testid") + slot;
  if (el.id) return `#${CSS.escape(el.id)}`;
  if (stable && slot) return `${tag}${stable}`;
  const one = attr("data-testid") || attr("aria-label");
  return one ? `${tag}${one}` : null;
}

let saved: string | null = null;

export function rememberFocus(): void {
  saved = focusSelector(document.activeElement);
}

export async function restoreFocus(): Promise<void> {
  const sel = saved;
  saved = null;
  await tick();
  const el = sel ? document.querySelector<HTMLElement>(sel) : null;
  (el ?? document.querySelector<HTMLElement>("[data-testid=open-settings]"))?.focus();
}
