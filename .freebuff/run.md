# Latex — preview run doc

## Reproduce the uncommitted artifacts

No environment files are needed for the renderer dev server; there are no `.env*`
files to copy and the renderer needs no build step to serve (Vite compiles on the
fly). `node_modules` must be installed (`npm install`).

Optional but required for the browser preview to show the real UI instead of the
error fallback: `src/renderer/src/mockBridge.ts` installs an in-memory mock of the
Electron preload bridge (`window.latex`) when running in a plain browser in dev.
It is gated on `import.meta.env.DEV` and skipped whenever `window.latex` exists
(real Electron), and it is dead-code-eliminated from production bundles. No action
needed to reproduce it — it ships in the repo.

## Run the server

- Command: `npm run dev` (Vite renderer dev server, `vite --host 127.0.0.1`, port **5173**).
- The app is Electron + Vite; the full desktop app runs via `npm run dev:electron`
  (starts Vite, then Electron with `VITE_DEV_SERVER_URL=http://127.0.0.1:5173`).
  The browser preview only shows the renderer (with the mock bridge).
- Production build: `npm run build` (Vite renderer + `tsc -p tsconfig.main.json`).
