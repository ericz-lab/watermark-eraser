# Watermark Eraser (AI 去水印)

Remove a watermark, logo or date stamp from a picture with your Space's picture model. Pictures only, no video.

- **Mark it**: brush over it, or use **Find with AI** and correct the marks with the brush or eraser.
- **Only that area changes**: the model gets square parts around the marks. Each answer is aligned with the original and its colors are matched; then only the marked area and a soft edge (at most about 24 pixels wide) are replaced. The result is a PNG.
- **What was hidden is made up**, not recovered. Check faces, text and complex patterns closely.

Use it only on pictures you own or may edit.

Results open in a before and after slider that zooms up to 8x. Work goes on after the page is closed, and a retry runs only the unfinished parts. The page is in Chinese and English, with light and dark themes.

## Privacy

Erasing sends the marked areas and what surrounds them to the picture model your Space uses (OpenAI with the default codex runtime). **Find with AI** sends a copy of the whole picture, at most 1600 pixels a side, to a model that reads pictures: Anthropic with the default claude runtime, or the app's default (codex) without one. Brushing by hand skips that step. Originals and results are saved in your Space.

## Models

The app's calls have these tags: `erase` (pictures, `codex/intermediate`) and `detect` (reading, `claude/intermediate`). Change their models in **Settings → Models**.

## Install

Install it from the app store in your Space, or run `space app install watermark-eraser`. It needs a picture model (a codex runtime by default).

## Development

`bun test` runs the tests. See [AGENTS.md](AGENTS.md) for how it works.

MIT licensed.
