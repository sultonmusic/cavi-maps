# Notes for AI assistants (Claude, Codex, Copilot, Gemini…)

Read this before changing Cavi Maps.

## Rules

- UI text is **Russian**. Keep new strings in Russian and in the same tone.
- The map must keep working **offline**: no external tile servers, fonts, CDNs or analytics.
  All map data is served from `public/`.
- The site is served from two roots: `/` (Firebase) and `/cavi-maps/` (GitHub Pages).
  Never write `fetch('/file.json')`, `new Worker('/x.js')` or `href="/page"` directly —
  wrap the path with `siteUrl('/file.json')` from `lib/site-url.ts`.
  In `public/sw.js` and `public/route-worker.js` resolve paths from the script's own location.
- The service worker cache is named after the build automatically (`vite.config.ts` writes
  `version.json`, `scripts/build-offline-manifest.mjs` stamps `dist/sw.js`): nothing to bump by hand.
- Do not commit `security/`, `dist/` or `node_modules/`.
- Do not hand-edit generated data in `public/atlas-*` or `public/graph-*.json`;
  regenerate it with the matching script in `scripts/` (see README-RU.md).

## Before you push

```bash
npm run check
npm run build
node scripts/check-routing.mjs --real
```

`scripts/check-planner.mjs` is an old harness that fails regardless of changes — ignore it.

Pushing to `main` rebuilds https://sultonmusic.github.io/cavi-maps/ through GitHub Actions
(`.github/workflows/pages.yml` writes the `gh-pages` branch; watch the **Actions** tab).
If Actions cannot run, publish from a local checkout with `bash scripts/deploy-gh-pages.sh`.
Never edit the `gh-pages` branch by hand — it is generated. Prefer small commits with clear messages.
