# Watermark Eraser

An ai-space app made inside ai-space. This directory is its source; what runs is the installed
package, made from it by `space app build watermark-eraser`.

- `space.yaml` - the app's declaration (spec 2, docs/app-packages.md in ai-space). Raise nothing by
  hand: `space app build` raises the patch version each time.
- `server.ts` - the process, loopback only, in background mode: calls go on after the page is closed.
- `kind.ts` - the prompts (`erase`, `detect`), the limits, and `parseBoxes` for the detection's answer.
- `jobs.ts` - jobs, their parts, the queue (2 calls at a time), the files and the shared routes. Data
  is in `SPACE_APP_DATA_DIR`: `main.db` and `files/<job id>/`.
- `model.ts` - `draw` (`/api/model/image`) and `look` (`/api/model/run`). `images.ts` reads image headers.
- `public/pixels.ts` - cutting, aligning and blending on plain arrays, covered by the tests.
- `public/canvas.ts` - canvas helpers. `public/compare.ts` - the before/after slider.
- `public/shell.ts` - language, theme, history, and a job's progress and result. `public/app.ts` - this
  app's own strings, editor and `compose`.

`images.ts`, `model.ts`, `jobs.ts`, `app.test.ts`, and `pixels.ts`, `canvas.ts`, `compare.ts` and
`shell.ts` in `public/` are the same as in `ai-upscale`. Change both copies: a test compares them when
both sources are on the machine. `bun test` runs all the tests.

## How a picture is made

The picture model redraws everything, and one measured answer was 1254 x 1254. So the page cuts square
parts, the server sends each to the model, and the page puts the answers back (`compose`) and saves
the result. Each part is first moved back onto the original (`align`). The part goes to the model with its mask (`img1`, `img2`). `placePatch` and `applyMask` then put back
only the marked pixels and a soft edge (at most about 24 px wide). Every other pixel stays as decoded,
so the result is always a PNG.

- An answer that is not square fails its part: parts go back by position.
- The first failure stops the waiting parts, so a usage limit does not spend more calls. A retry runs
  only the unfinished parts. Calls cut off by a restart wait for a person's retry.
- Correlation with the original below 0.8 shows a warning. That threshold has not been checked
  against real answers.
- `Reading prompt from stdin...` as the error can hide Codex's real reason, such as a usage limit. Run
  `codex exec --json` directly to see it. The page shows it as a possible usage limit.

Rules: Bun and its built-in APIs only (`Bun.serve`, `bun:sqlite`, `fetch`), no `node_modules`; keep
data under the directory in `SPACE_APP_DATA_DIR` when the app needs to keep any. After a change, run
`space app build watermark-eraser` and open the app to check it.

Keep what the template already does. Each of these was once fixed by hand in many apps:

- **Usage.** `public/index.html` loads `/_space/usage.js`, so the panel shows the app's time in use.
  Keep the line in every page.
- **Fix this.** `public/index.html` also loads `/_space/feedback.js`, the space's Fix this (随手改) button.
  Keep it in every page. What a person sends with it becomes an ai-todo task that the Fix Engineer fixes
  by this file's rules, so keep the rules, the checks and the deploy channel here current.
- **Models.** Call models through `model.ts` and give each call a `tag` (`translate`, `summary`).
  Never name a model: the Space chooses it, and the operator can change it per app and tag.
- **Timeouts.** `server.ts` sets `idleTimeout: 255` and `model.ts` turns off fetch's timeout. A
  stream or a long model call would otherwise be cut after 10 s or 5 minutes.
- **Phone width.** `style.css` keeps the page from growing wider than the screen. Check every page
  at 375 px and 1440 px wide, in both languages and both themes; long words, URLs, tables and
  images must not widen it.
- **Full-bleed.** The page fills the window edge to edge on a desktop and a phone: no page padding,
  outer border, rounded card or shadow around the app. Regions touch the edges and are split by
  1px rules (`.bar`, `main` in `style.css`).
- **Chinese and English.** Every visible string, `aria-label` and `title` included, is in the `zh`
  and `en` dictionaries in `app.ts` and goes through `t()`. Shared strings are in `shell.ts`. The 中 / EN switch in the top bar stays. The page takes a `?lang=` hint, then the saved
  choice, then the browser. Give `space.yaml` an `i18n: zh:` title and description too.
- **Theme.** The button in the top bar cycles system → light → dark; the default follows the
  system and the choice is saved. The inline script in `<head>` applies it before the first paint;
  keep it there. Colors are the tokens at the top of `style.css`, with the dark set written twice
  (system dark and `data-theme="dark"`). Use the tokens, not fixed colors.
- **System bar.** Inside ai-space the page's header folds away and the panel's one bar stands over it.
  Every control in the header the person needs carries `data-space-item` (`="main"` for the main
  action, `="back"` for the way out of what is open), or it cannot be reached there; the logo, the name,
  中 / EN and the theme button do not. Keep the `bar.js` line in `<head>` and the `space-bar` listener in
  `shell.ts` (docs/app-spec.md#the-system-bar in ai-space).
- **Icon.** `icon.svg` is the panel tile and the browser tab icon.
- **No fixed hosts.** Never write a host name, a machine name or a public URL into the code. Use
  relative URLs in the page and `SPACE_API_URL` on the server.
