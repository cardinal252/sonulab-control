# Design source

`design/` is the source of truth for the UI. The published Design artifact is a view of these files.

- `*.dc.html`, `canvas.json`: the design boards (desktop, tablet, phone, dials view, tuner, strobe tuner).
- `tokens.json`: colours, radii, sizes, fonts and breakpoints shared with the app.
- `gen-tokens.mjs`: writes `app/src/tokens.css` from `tokens.json` (`pnpm --dir app design:sync`).
- `check-tokens.mjs`: fails if a board uses a colour that is not a token (`pnpm --dir app design:check`).

Workflow: change the design here, run `design:sync`, update the matching Svelte component, then republish `design/` to the artifact.
Reverse: comments on the artifact become edits to these files first, then a republish.
