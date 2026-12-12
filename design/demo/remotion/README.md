# README visuals

The banner and the two demo GIFs in `docs/` are Remotion compositions. The popup in every scene is the extension's own markup and stylesheet (`design/popup/states.html`, `design/popup/popup.css`), imported as text in `src/popup.ts`, so the visuals follow the product.

| Composition | Output |
|---|---|
| `Hero` (still, 1280x640) | `docs/hero.png`, rendered at 2x |
| `DemoRecord` (960x600, 12.5 s) | `docs/demo-record.gif` |
| `DemoTranscript` (960x600, 8 s) | `docs/demo-transcript.gif` |

```sh
npm i
npm run dev      # Remotion Studio, live preview
npm run render   # writes the three files into docs/ (needs ffmpeg)
```

After a change of the popup design, regenerate the gallery first (`node design/popup/build-states.mjs`), then render.

Remotion has its own licence: free for individuals and small teams, see remotion.dev/license.
