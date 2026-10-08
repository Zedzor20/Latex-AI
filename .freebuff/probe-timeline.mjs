/** Open a prompted conversation, then measure .chatTimelineRight computed width + right-half elements + screenshot. */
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
const ev = (expression) => send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }).then((r) => (r.result || {}).value);
await send("Page.enable");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Open the TCP conversation from Recents
const clicked = await ev(`(() => { const row = [...document.querySelectorAll('.recentRow')].find(e => (e.textContent || '').includes('TCP three-way')); const btn = row && row.querySelector('button'); if (btn) btn.click(); return Boolean(btn); })()`);
console.log("clicked rec:", clicked);
await sleep(1500);

const out = await ev(`(() => {
  const tl = document.querySelector('.chatTimelineRight');
  const res = { vw: window.innerWidth, vh: window.innerHeight, timeline: null, rightEls: [] };
  if (tl) {
    const r = tl.getBoundingClientRect(); const cs = getComputedStyle(tl);
    res.timeline = { left: Math.round(r.left), w: Math.round(r.width), cssW: cs.width, maxWidth: cs.maxWidth, minWidth: cs.minWidth, disp: cs.display, parent: tl.parentElement.className.slice(0,50) };
  }
  document.querySelectorAll('*').forEach(el => {
    const r = el.getBoundingClientRect();
    if (r.width > 200 && r.left > window.innerWidth * 0.55 && r.height > 150) {
      res.rightEls.push({ tag: el.tagName, cls: String(el.className || '').slice(0, 55), left: Math.round(r.left), w: Math.round(r.width) });
    }
  });
  res.rightEls = res.rightEls.slice(-8);
  return JSON.stringify(res, null, 1);
})()`);
console.log(out);
const s = await send("Page.captureScreenshot", { format: "png" });
fs.writeFileSync(".freebuff/live-timeline.png", Buffer.from(s.data, "base64"));
console.log("saved .freebuff/live-timeline.png");
process.exit(0);
