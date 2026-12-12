# Design

Sources and generators for the Meet Recorder UI. The files Chrome loads are in `extension/`; after a change here, copy the template and stylesheets to `extension/src/` and the PNGs to `extension/icons/`.

| Path | What |
|---|---|
| `popup/popup.html`, `popup/popup.css` | Popup template (every state is a `<section data-state="…" hidden>`) and its styles. |
| `popup/build-states.mjs` → `popup/states.html` | Gallery of every popup state and variant, light and dark. Generated; do not edit. `preview.css` is gallery-only. |
| `pages/` | Welcome page, microphone permission page and their stylesheet. |
| `icon/` | Master SVGs, pixel-snapped 16 px SVGs, PNG exports and `build-icons.mjs`, which regenerates all of them and the toolbar preview. |
| `brand/` | Lockup and wordmark, light and dark. |
| `store/build-store.mjs` | Generates Chrome Web Store screenshots and promo images into `store/png/`. |
| `tools/measure.mjs`, `tools/shoot.mjs` | Height of every popup state; a PNG per state. |

The generators need a Chrome binary (`google-chrome` on the PATH, or Google Chrome on macOS for the icons).

## Rules

- **Colour:** evergreen `#006457` on light, mint `#78E2C4` on dark, warm neutral surfaces. Red only means "recording" and "stop". Warnings are amber. All colours are CSS custom properties at the top of `popup.css` and `pages.css`.
- **Type:** the system font; monospace for file names, the timer and technical details. No web fonts: the extension makes no network requests.
- **Mark:** five waveform bars that form an M. Toolbar states differ by shape, not only by colour: bare grey bars (not a Meet tab), bars on a green disc (Meet tab, ready), a red octagon with a stop square (recording).
- **Popup:** 340 px wide, no state taller than 600 px (`node design/tools/measure.mjs design/popup/states.html`).
- **Accessibility:** WCAG 2.2 AA. Text contrast at least 4.5:1, interface parts at least 3:1, visible focus ring, native controls, motion stops with `prefers-reduced-motion`.
- **CSP:** no inline scripts, no inline handlers, no `style=""` attributes.
- **Trademark:** "Google Meet" only as a description of where the extension works. No Google colours, fonts or icon shapes.
