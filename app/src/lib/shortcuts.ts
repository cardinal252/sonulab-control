// Global keyboard shortcuts for the main editing view. Pure: the caller decides what to do with the answer.
export type ShortcutAction = "undo" | "redo" | "save" | "compare" | "settings";

export interface KeyLike {
  key: string;
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  target?: EventTarget | null;
}

const typing = (t: EventTarget | null | undefined) => {
  const el = t as { tagName?: string; isContentEditable?: boolean } | null | undefined;
  const tag = el?.tagName?.toLowerCase();
  return tag === "input" || tag === "textarea" || tag === "select" || !!el?.isContentEditable;
};

/**
 * Cmd/Ctrl+Z undo, Cmd/Ctrl+Shift+Z or Ctrl+Y redo, Cmd/Ctrl+S save, Cmd/Ctrl+Shift+B toggle A/B compare.
 * While a text field has focus, undo and redo are left to the field.
 */
export function shortcutFor(e: KeyLike): ShortcutAction | null {
  const mod = e.metaKey || e.ctrlKey;
  if (!mod || e.altKey) return null;
  const k = e.key.toLowerCase();
  if (k === "," && !e.shiftKey) return "settings"; // Cmd+, (the macOS Settings key), Ctrl+, elsewhere
  if (k === "s" && !e.shiftKey) return "save";
  if (k === "b" && e.shiftKey) return "compare";
  if (typing(e.target)) return null;
  if (k === "z") return e.shiftKey ? "redo" : "undo";
  if (k === "y" && !e.shiftKey && e.ctrlKey) return "redo";
  return null;
}
