import { describe, expect, it } from "vitest";
import { shortcutFor } from "./shortcuts";

const k = (key: string, o: Partial<Parameters<typeof shortcutFor>[0]> = {}) => shortcutFor({ key, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, ...o });

describe("shortcuts", () => {
  it("maps the documented keys on either modifier", () => {
    expect(k("z", { metaKey: true })).toBe("undo");
    expect(k("Z", { ctrlKey: true, shiftKey: true })).toBe("redo");
    expect(k("y", { ctrlKey: true })).toBe("redo");
    expect(k("s", { metaKey: true })).toBe("save");
    expect(k("B", { metaKey: true, shiftKey: true })).toBe("compare");
  });
  it("ignores plain keys, Alt combinations and Cmd+Y", () => {
    expect(k("z")).toBeNull();
    expect(k("z", { metaKey: true, altKey: true })).toBeNull();
    expect(k("y", { metaKey: true })).toBeNull();
    expect(k("b", { metaKey: true })).toBeNull();
  });
  it("leaves undo and redo to a focused text field but still saves", () => {
    const input = { tagName: "INPUT" } as unknown as EventTarget;
    expect(k("z", { metaKey: true, target: input })).toBeNull();
    expect(k("y", { ctrlKey: true, target: input })).toBeNull();
    expect(k("s", { metaKey: true, target: input })).toBe("save");
    expect(k("z", { metaKey: true, target: { tagName: "DIV", isContentEditable: true } as unknown as EventTarget })).toBeNull();
    expect(k("z", { metaKey: true, target: { tagName: "BUTTON" } as unknown as EventTarget })).toBe("undo");
  });
});

it("Cmd/Ctrl+comma opens Settings, even from a text field", () => {
  expect(k(",", { metaKey: true })).toBe("settings");
  expect(k(",", { ctrlKey: true, target: { tagName: "INPUT" } as unknown as EventTarget })).toBe("settings");
  expect(k(",")).toBeNull();
});
