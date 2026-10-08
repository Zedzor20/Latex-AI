/** Capture a full-viewport screenshot to inspect the composer + message layout live. */
import fs from "node:fs";
const PORT = 9232;
const lr = await fetch(`http://127.0.0.1:${PORT}/json/list`);
const page = (await lr.json()).find((t) => t.type === "page");
if (!page) { console.log("NO PAGE"); process.exit(0); }
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r) => (ws.onopen = r));
let id = 0;
const pending = new Map();
ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } };
const send = (m, p = {}) => new Promise((res) => { const i = ++id; pending.set(i, (x) => res(x.result)); ws.send(JSON.stringify({ id: i, method: m, params: p })); });
await send("Page.enable");
const s = await send("Page.captureScreenshot", { format: "png" });
fs.writeFileSync(".freebuff/live-now.png", Buffer.from(s.data, "base64"));
console.log("saved .freebuff/live-now.png");
// Also dump: right-half elements again but WITHOUT class filter, incl. fixed
const ev = await send("Runtime.evaluate", { expression: `(() => {
  const out = [];
  document.querySelectorAll('*').forEach(el => {
    const r = el.getBoundingClientRect();
    if (r.width > 300 && r.left > window.innerWidth * 0.5 && r.height > 200) {
      out.push({ tag: el.tagName, cls: String(el.className || '').slice(0, 60), left: Math.round(r.left), w: Math.round(r.width) });
    }
  });
  return JSON.stringify({ vw: window.innerWidth, els: out.slice(-10) }, null, 1);
})()`, returnByValue: true });
console.log((ev.result || {}).value);
process.exit(0);
