import { describe, expect, it, vi } from "vitest";
import { setDragGhost } from "./dragghost";

describe("setDragGhost", () => {
  it("hands the browser a detached clone of just the dragged element, then cleans it up", async () => {
    document.body.innerHTML = `<div id="grid"><button class="blk drag" data-testid="chain-slot"><span>Amp</span></button><i>neighbour</i></div>`;
    const el = document.querySelector<HTMLElement>(".blk")!;
    const setDragImage = vi.fn();
    const e = { dataTransfer: { setDragImage }, clientX: 30, clientY: 40 } as unknown as DragEvent;
    setDragGhost(e, el, "red");
    expect(setDragImage).toHaveBeenCalledTimes(1);
    const [ghost] = setDragImage.mock.calls[0] as [HTMLElement];
    expect(ghost).not.toBe(el);
    expect(ghost.textContent).toBe("Amp"); // the block alone, not its neighbour
    expect(ghost.classList.contains("drag")).toBe(false);
    expect(ghost.hasAttribute("data-testid")).toBe(false);
    expect(ghost.style.position).toBe("fixed");
    expect(ghost.style.background).toBe("red");
    expect(document.body.contains(ghost)).toBe(true);
    await new Promise((r) => setTimeout(r, 5));
    expect(document.body.contains(ghost)).toBe(false);
  });
  it("does nothing where there is no drag image support (tests, old webviews)", () => {
    const el = document.createElement("div");
    expect(() => setDragGhost({ dataTransfer: null } as unknown as DragEvent, el)).not.toThrow();
    expect(() => setDragGhost({ dataTransfer: {} } as unknown as DragEvent, el)).not.toThrow();
  });
});
