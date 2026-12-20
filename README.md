# Meteo Web — AVI to GBA

Browser-based video-to-GBA project with a Meteo-inspired interface.

## Current build

The web page now has an experimental conversion pipeline:
- Local video selection and drag-and-drop.
- Browser-side video and audio decoding with MediaBunny.
- 240 × 160 GBA-oriented frame processing.
- Configurable frame rate and monochrome output.
- A generated `.gba` ROM that includes a video player.
- Progress reporting and a download button.

## Important format distinction

The original Meteo 1.5.0 converter uses the COMET video codec and its own GBA player. This project has **not** reverse-engineered or implemented that original COMET format yet.

The current experimental export uses the separate open-source `vid2gba` player/container engine, built as WebAssembly during GitHub Actions. Its output is a real ROM for that player format, but it is **not a Meteo COMET ROM**. Do not label it as COMET-compatible.

Upstream engine: https://github.com/BrandonKowalski/vid2gba  
The upstream project is MIT-licensed; its source is fetched at a pinned commit during the build rather than copied into this repository.

## Browser requirements

The browser must be able to decode the video's codec. AVI is a container, not a guarantee that the codec inside is supported. If the browser cannot decode the video, re-encode it to MP4/H.264 first.

The experimental player currently limits output ROMs to 32 MiB. Long videos may need a lower frame rate or lower quality. Audio is encoded to the format used by the upstream player.

## GitHub Pages

The workflow builds the WebAssembly module and the static site, then deploys the `dist` folder to GitHub Pages.

Site:
https://10574084-cmd.github.io/MeteoHTML5PORT-Avi-To-gba/

## Main files

- `index.html` — page structure.
- `style.css` — responsive design.
- `src/main.ts` — file loading, preview, and UI.
- `src/converter.worker.ts` — browser-side conversion worker.
- `vite.config.js` — GitHub Pages asset base and build configuration.
- `.github/workflows/deploy.yml` — builds WebAssembly and deploys the site.
