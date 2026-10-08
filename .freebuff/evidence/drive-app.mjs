/**
 * Minimal Chrome DevTools Protocol driver for the running Latex app.
 *
 * agent-browser could not attach to this Electron endpoint, so this talks to
 * the same port directly with the `ws` client that already ships in the project.
 *
 *   node .freebuff/evidence/drive-app.mjs <mode> [args]
 *
 * Modes:
 *   inspect  — dump interactive elements and app facts
 *   shot <name> — capture a PNG of the app window
 *   eval "<js>" — evaluate an expression in the renderer and print the result
 *   terminal — full minimize/restore/close lifecycle check
 */
import fs from "node:fs";
import WebSocket from "ws";

const PORT = process.env.CDP_PORT ?? "9222";

async function pageTarget() {
  const res = await fetch(`http://127.0.0.1:${PORT}/json/list`);
  const list = await res.json();
  const page = list.find((t) => t.type === "page");
  if (!page) throw new Error("no page target on :" + PORT);
  return page;
}

let seq = 0;
function connect(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url, { perMessageDeflate: false });
    const pending = new Map();
    ws.on("message", (raw) => {
      const msg = JSON.parse(raw.toString());
      const entry = pending.get(msg.id);
      if (!entry) return;
      pending.delete(msg.id);
      if (msg.error) entry.reject(new Error(msg.error.message));
      else entry.resolve(msg.result);
    });
    ws.on("error", reject);
    ws.on("open", () =>
      resolve({
        send: (method, params = {}) =>
          new Promise((res, rej) => {
            const id = ++seq;
            pending.set(id, { resolve: res, reject: rej });
            ws.send(JSON.stringify({ id, method, params }));
          }),
        close: () => ws.close()
      })
    );
  });
}

/** Evaluate a JS expression in the renderer, awaiting a promise if needed. */
async function evaluate(session, expression) {
  const r = await session.send("Runtime.evaluate", {
    expression,
    awaitPromise: true,
    returnByValue: true,
    userGesture: true
  });
  if (r.exceptionDetails) {
    throw new Error(r.exceptionDetails.exception?.description ?? "evaluate threw");
  }
  return r.result.value;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const [mode, ...rest] = process.argv.slice(2);
  const target = await pageTarget();
  const session = await connect(target.webSocketDebuggerUrl);

  try {
    if (mode === "eval") {
      console.log(JSON.stringify(await evaluate(session, rest.join(" ")), null, 2));
      return;
    }

    if (mode === "shot") {
      const name = rest[0] ?? "app";
      const { data } = await session.send("Page.captureScreenshot", { format: "png" });
      const out = `.freebuff/evidence/${name}.png`;
      fs.writeFileSync(out, Buffer.from(data, "base64"));
      console.log("wrote", out);
      return;
    }

    if (mode === "inspect") {
      const facts = await evaluate(session, `JSON.stringify({
        title: document.title,
        rootChars: document.getElementById("root")?.innerHTML.length ?? 0,
        bridge: typeof window.latex !== "undefined",
        buttons: [...document.querySelectorAll("button")].map(b => (b.title || b.getAttribute("aria-label") || b.textContent || "").trim().slice(0, 40)).filter(Boolean).slice(0, 40),
        scroller: !!document.querySelector(".scrollCushion")
      })`);
      console.log(JSON.stringify(JSON.parse(facts), null, 2));
      return;
    }

    if (mode === "reload") {
      // Reloading the renderer is the honest "reopen Latex" for persistence:
      // every in-memory store is rebuilt from disk, so anything that still shows
      // up afterwards came from the saved conversation rather than from state.
      await session.send("Page.reload", { ignoreCache: false });
      await sleep(4000);
      console.log("reloaded; root chars =", await evaluate(session, "document.getElementById('root')?.innerHTML.length ?? 0"));
      return;
    }

    if (mode === "sessions") {
      console.log(JSON.stringify(await evaluate(session, "window.latex.terminal.sessions()"), null, 2));
      return;
    }

    if (mode === "terminal") {
      console.log("── terminal lifecycle ─────────────────────────────────");

      // 1. Open the terminal through the real UI control.
      const opened = await evaluate(session, `(async () => {
        const toggle = [...document.querySelectorAll("button")]
          .find(b => /^Open Terminal$/i.test(b.title || ""));
        if (!toggle) return "TOGGLE_NOT_FOUND:" + [...document.querySelectorAll("button")].map(b=>b.title).join("|");
        toggle.click();
        return "clicked:" + toggle.title;
      })()`);
      console.log("open ->", opened);
      await sleep(3000);

      const after = await evaluate(session, "window.latex.terminal.sessions()");
      console.log("sessions after open:", JSON.stringify(after));
      const pids = after.map((s) => s.pid);

      // 2. Minimize through the panel's own button.
      //
      // Selectors here are scoped to `.terminalPanel` on purpose. The TopBar has
      // a terminal TOGGLE whose title flips from "Open Terminal" to
      // "Close Terminal" when the panel is up, so a case-insensitive title
      // match on the whole document silently clicks the toggle instead of the
      // panel's close button and merely hides the panel — which reads exactly
      // like "close does not work".
      const minimized = await evaluate(session, `(() => {
        const b = document.querySelector(".terminalPanel button[title^='Minimize']");
        if (!b) return "MIN_BUTTON_NOT_FOUND";
        b.click();
        return "clicked";
      })()`);
      console.log("minimize ->", minimized);
      await sleep(2500);

      const duringMin = await evaluate(session, "window.latex.terminal.sessions()");
      const panelHidden = await evaluate(session, `(() => {
        const p = document.querySelector(".terminalPanel");
        const chip = document.querySelector(".terminalMinimized");
        return JSON.stringify({ panelPresent: !!p, panelDisplay: p ? getComputedStyle(p).display : null, chipPresent: !!chip });
      })()`);
      console.log("sessions while minimized:", JSON.stringify(duringMin));
      console.log("dom while minimized:", panelHidden);

      // 3. Restore from the chip.
      const restored = await evaluate(session, `(() => {
        const chip = document.querySelector(".terminalMinimized");
        if (!chip) return "CHIP_NOT_FOUND";
        chip.click();
        return "clicked";
      })()`);
      console.log("restore ->", restored);
      await sleep(2000);

      const afterRestore = await evaluate(session, "window.latex.terminal.sessions()");
      const visible = await evaluate(session, `(() => {
        const p = document.querySelector(".terminalPanel");
        return p ? getComputedStyle(p).display : "no panel";
      })()`);
      console.log("sessions after restore:", JSON.stringify(afterRestore));
      console.log("panel display after restore:", visible);

      const sameIds = duringMin.length === afterRestore.length
        && duringMin.every((s) => afterRestore.some((r) => r.id === s.id && r.pid === s.pid));
      console.log("\nRESULT minimize kept the same PTY/session:", sameIds ? "YES" : "NO");
      console.log("RESULT no new PTY was created on restore:", afterRestore.length <= pids.length ? "YES" : "NO");

      // 4. Explicit close terminates it — the panel's OWN close button.
      const closed = await evaluate(session, `(() => {
        const b = document.querySelector(".terminalPanel .terminalBtnClose");
        if (!b) return "CLOSE_BUTTON_NOT_FOUND";
        b.click();
        return "clicked:" + b.title;
      })()`);
      console.log("close ->", closed);
      await sleep(2500);
      const afterClose = await evaluate(session, "window.latex.terminal.sessions()");
      const panelGone = await evaluate(session, "!document.querySelector('.terminalPanel')");
      console.log("sessions after explicit close:", JSON.stringify(afterClose));
      console.log("panel removed:", panelGone);
      console.log("RESULT explicit close terminated the shell:", afterClose.length === 0 ? "YES" : "NO");
      console.log("RESULT explicit close removed the panel:", panelGone ? "YES" : "NO");
      return;
    }

    console.log("unknown mode:", mode);
    process.exitCode = 2;
  } finally {
    session.close();
  }
}

main().catch((err) => {
  console.error("DRIVER ERROR:", err.message);
  process.exitCode = 1;
});
