// Open/closed state of the Library sheet (snapshots, changes since saved, setlists). UI only.
export type LibraryTab = "library" | "changes" | "setlists" | "templates" | "models" | "tone3000";

class LibrarySheet {
  open = $state(false);
  tab = $state<LibraryTab>("library");
  /** The library entry whose differences from the current sound are shown. */
  compareId = $state<string | null>(null);
  /** The library entry waiting for a "Delete?" confirmation. */
  confirmDelete = $state<string | null>(null);
  error = $state("");
  show(tab: LibraryTab = "library") { this.open = true; this.tab = tab; this.error = ""; this.compareId = null; this.confirmDelete = null; }
  close() { this.open = false; this.compareId = null; this.confirmDelete = null; this.error = ""; }
}
export const librarySheet = new LibrarySheet();
