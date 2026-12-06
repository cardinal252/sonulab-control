import { describe, expect, it } from "vitest";
import { EditHistory, MAX_STEPS, MERGE_MS } from "./history";

describe("EditHistory", () => {
  it("undoes and redoes in order, and a new edit drops the redo side", () => {
    const h = new EditHistory();
    h.record("a", 1, 2, "A", 0);
    h.record("b", 5, 6, "B", 10_000);
    expect(h.undoLabel).toBe("B");
    expect(h.undo()!.values[0]).toEqual({ path: "b", before: 5, after: 6 });
    expect(h.canRedo).toBe(true);
    expect(h.redoLabel).toBe("B");
    h.record("c", 0, 1, "C", 20_000);
    expect(h.canRedo).toBe(false);
    expect(h.undo()!.label).toBe("C");
    expect(h.undo()!.label).toBe("A");
    expect(h.undo()).toBeNull();
  });
  it("merges quick edits to one parameter and drops a drag that returns to its start", () => {
    const h = new EditHistory();
    h.record("a", 1, 2, "A", 0);
    h.record("a", 2, 3, "A", MERGE_MS - 1);
    expect(h.size).toBe(1);
    expect(h.undo()!.values[0]).toEqual({ path: "a", before: 1, after: 3 });
    h.redo();
    h.record("a", 3, 1, "A", MERGE_MS); // merged into the step, which now starts and ends at 1
    expect(h.size).toBe(0);
    h.record("a", 1, 2, "A", 0);
    h.record("a", 2, 3, "A", MERGE_MS * 5);
    expect(h.size).toBe(2);
    h.record("b", 0, 1, "B", MERGE_MS * 5 + 1);
    expect(h.size).toBe(3);
  });
  it("ignores no-op edits", () => {
    const h = new EditHistory();
    h.record("a", 1, 1, "A");
    h.recordMany([{ path: "a", before: [1], after: [1] }], "x");
    expect(h.canUndo).toBe(false);
  });
  it("tracks whether the saved state is reached", () => {
    const h = new EditHistory();
    expect(h.atClean).toBe(true);
    h.record("a", 1, 2, "A", 0);
    expect(h.atClean).toBe(false);
    h.markClean();
    expect(h.atClean).toBe(true);
    h.record("a", 2, 3, "A", 100); // not merged into a saved step
    expect(h.size).toBe(2);
    expect(h.atClean).toBe(false);
    h.undo();
    expect(h.atClean).toBe(true);
    h.undo();
    expect(h.atClean).toBe(false);
    h.redo();
    expect(h.atClean).toBe(true);
    h.markUnrecorded();
    expect(h.atClean).toBe(false);
    h.undo();
    expect(h.atClean).toBe(false);
  });
  it("is bounded and reset clears everything", () => {
    const h = new EditHistory();
    for (let i = 0; i < MAX_STEPS + 5; i++) h.record(`p${i}`, 0, 1, "x", i * 10_000);
    expect(h.size).toBe(MAX_STEPS);
    h.markClean();
    h.reset();
    expect(h.canUndo || h.canRedo).toBe(false);
    expect(h.atClean).toBe(true);
  });
});
