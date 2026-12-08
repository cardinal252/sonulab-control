# Design source

`design/` is the source of truth for the UI. The published Design artifact is a view of these files.

- `*.dc.html`, `canvas.json`: the design boards (32 files: desktop, tablet and phone layouts, dials view, Live, tuner and strobe tuner, chain views, amp and effect faceplates, EQ, Settings, Theme, unsaved-changes dialog a few effect boards, and nine proposal boards for open enhancement issues, see ../docs/enhancement-plan.md). `canvas.json` places 21 of them on the canvas with their titles; the rest are files only.
- `tokens.json`: colours (dark and light), category and amp colours, radii, sizes, fonts and breakpoints shared with the app, plus a list of allowed colour exceptions.
- `gen-tokens.mjs`: writes `app/src/tokens.css` (generated, do not edit) from `tokens.json`, including the light palette (`pnpm --dir app design:sync`).
- `check-tokens.mjs`: fails if a `*.dc.html` board uses a hex colour that is not a token or listed exception (alpha variants of a token pass) (`pnpm --dir app design:check`). It checks the boards only, not `tokens.css` or the Svelte source, and `pnpm test` and CI run it.

Workflow: change the design here, run `design:sync`, update the matching Svelte component, then republish `design/` to the artifact.
Reverse: comments on the artifact become edits to these files first, then a republish.

## Publishing to the Design artifact
Boards (`*.dc.html`) are templated, so a local file preview does not render them; check a board by running its script with node. Publish with the artifact tools (`publish_files`, mode `patch`, `base_version` = the live version; `canvas.json` via `edit_version`). A publish overwrites anything saved directly in the design page, so tell the user first. Colours must be tokens (`pnpm design:check`), and the boards must follow the app (see [docs/ui-conventions.md](../docs/ui-conventions.md)).

