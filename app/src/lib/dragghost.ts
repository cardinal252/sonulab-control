/**
 * Make the picture that follows the pointer during a drag show ONLY the dragged element. Left to itself the
 * webview snapshots the element's rectangle of the page, which can include whatever is painted behind or around it
 * (wires, neighbouring blocks, drop targets). The picture is a clone of the element on a fixed, off-screen spot,
 * removed again straight after the browser has taken it.
 */
export function setDragGhost(e: DragEvent, el: HTMLElement, opaque?: string, centred = false): void {
  const dt = e.dataTransfer;
  if (!dt || typeof dt.setDragImage !== "function") return;
  const r = el.getBoundingClientRect();
  const c = el.cloneNode(true) as HTMLElement;
  c.classList.remove("drag");
  c.removeAttribute("data-testid");
  c.removeAttribute("id");
  Object.assign(c.style, {
    position: "fixed", left: "-10000px", top: "0", width: `${r.width}px`, height: `${r.height}px`, margin: "0",
    transform: "none", filter: "none", pointerEvents: "none", opacity: "1",
  });
  if (opaque) c.style.background = opaque;
  document.body.appendChild(c);
  // Centred: the pointer is the middle of the picture, so what looks like it is over a target is.
  if (centred) dt.setDragImage(c, r.width / 2, r.height / 2);
  else dt.setDragImage(c, Math.max(0, e.clientX - r.left), Math.max(0, e.clientY - r.top));
  setTimeout(() => c.remove(), 0);
}
