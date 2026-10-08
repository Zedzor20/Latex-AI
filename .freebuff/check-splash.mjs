/**
 * Verifies the opening animation without showing anything on screen: the real
 * showSplash() runs, every window it creates is forced to opacity 0, and the
 * rendered DOM is then inspected.
 *
 * Run: npx electron .freebuff/check-splash.mjs
 */
import { app, BrowserWindow } from "electron";
import os from "node:os";
import path from "node:path";
import { closeSplash, showSplash } from "../dist/main/splash.js";

app.setPath("userData", path.join(os.tmpdir(), "latex-splash-check"));
app.disableHardwareAcceleration();
let firstFrameMs = -1;
const readyAt = Date.now();
app.on("browser-window-created", (_event, win) => {
  try {
    win.setOpacity(0);
  } catch {
    /* opacity is best-effort */
  }
  win.once("ready-to-show", () => {
    if (firstFrameMs < 0) firstFrameMs = Date.now() - readyAt;
  });
});

const started = Date.now();
app.whenReady().then(async () => {
  showSplash();
  await new Promise((r) => setTimeout(r, 1600));
  const win = BrowserWindow.getAllWindows()[0];
  if (!win) {
    console.log("RESULT no splash window was created");
    app.exit(1);
    return;
  }
  const probe = `(() => {
    try {
      const q = (s) => document.querySelector(s);
      const animOf = (s) => { const el = q(s); return el ? getComputedStyle(el).animationName : 'MISSING'; };
      const img = q('.mark');
      const card = q('.card');
      const r = card ? card.getBoundingClientRect() : null;
      return JSON.stringify({
        size: { w: window.innerWidth, h: window.innerHeight },
        name: q('.name') && q('.name').textContent,
        sub: q('.sub') && q('.sub').textContent,
        mark: img ? { complete: img.complete, w: img.naturalWidth, h: img.naturalHeight, src: img.src.slice(0, 24) } : null,
        card: r ? { w: Math.round(r.width), h: Math.round(r.height), left: Math.round(r.left), top: Math.round(r.top) } : null,
        overflow: document.documentElement.scrollHeight > window.innerHeight || document.documentElement.scrollWidth > window.innerWidth,
        anim: { mark: animOf('.mark'), bar: animOf('.bar i'), dot: animOf('.dots b'), card: animOf('.card') }
      });
    } catch (e) { return 'PROBE_ERROR ' + (e && e.message); }
  })()`;
  const raw = await win.webContents.executeJavaScript(probe).catch((e) => `EXEC_FAILED ${e.message}`);
  console.log(`splash painted its first frame ${firstFrameMs}ms after app-ready (probe finished at ${Date.now() - started}ms)`);
  console.log("SPLASH_DOM", raw);
  closeSplash();
  setTimeout(() => {
    console.log(`windows left after close: ${BrowserWindow.getAllWindows().length}`);
    app.exit(0);
  }, 700);
});
