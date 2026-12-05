# Design source

`design/` is the source of truth for the UI. The published Design artifact is a view of these files.

- `*.dc.html`, `canvas.json`: the design boards (desktop, tablet, phone, dials view, tuner, strobe tuner).
- `tokens.json`: colours, radii, sizes, fonts and breakpoints shared with the app.
- `gen-tokens.mjs`: writes `app/src/tokens.css` from `tokens.json` (`pnpm --dir app design:sync`).
- `check-tokens.mjs`: fails if a board uses a colour that is not a token (`pnpm --dir app design:check`).

Workflow: change the design here, run `design:sync`, update the matching Svelte component, then republish `design/` to the artifact.
Reverse: comments on the artifact become edits to these files first, then a republish.

## Publishing to the Design artifact
Boards (`*.dc.html`) are templated, so a local file preview does not render them; check a board by running its script with node. Publish with the artifact tools (`publish_files`, mode `patch`, `base_version` = the live version; `canvas.json` via `edit_version`). A publish overwrites anything saved directly in the design page, so tell the user first. Colours must be tokens (`pnpm design:check`), and the boards must follow the app (see [docs/ui-conventions.md](../docs/ui-conventions.md)).

