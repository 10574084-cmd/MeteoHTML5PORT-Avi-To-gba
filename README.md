# Meteo Web — AVI to GBA

Modern browser-based port project for the Meteo AVI-to-GBA workflow.

## Current build

This first version is a responsive web interface with:
- A short Meteo splash screen.
- Desktop, mobile and Chromebook-friendly layout.
- Local video file picker and drag-and-drop.
- Browser video playback and a 240 × 160 preview.
- A monochrome preview option.

**Important:** this is the first UI/preview milestone. It does not create a .gba file yet. The original executable's conversion format and the required GBA playback/encoding format still need to be reverse-engineered and verified. The page will not pretend to export a working ROM until that encoder exists.

Files are handled locally in the browser; no video upload server is used. Actual video codec support depends on the browser.

## GitHub Pages

The repository includes a GitHub Actions workflow at `.github/workflows/deploy.yml`. Enable GitHub Actions and set Pages' build and deployment source to **GitHub Actions** in the repository settings.

After the workflow completes, the site should be available at:

`https://10574084-cmd.github.io/MeteoHTML5PORT-Avi-To-gba/`

## Project files

- `index.html` — page structure and interface.
- `style.css` — responsive visual design.
- `app.js` — local video preview behavior.
- `.github/workflows/deploy.yml` — GitHub Pages deployment.

