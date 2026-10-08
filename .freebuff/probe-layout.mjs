/** One-shot layout probe: right-panel class/width, composer textarea centering, thinking scroll state. */
const PORT = 9232;
const lr = await fetch(`http://127.0.0.1:${PORT}/json/list`);
const page = (await lr.json()).find((t) => t.type === "page");
if (!page) { console.log("NO PAGE — app not running"); process.exit(0); }
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r) => (ws.onopen = r));
let id = 0;
const pending = new Map();
ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } };
const send = (m, p = {}) => new Promise((res) => { const i = ++id; pending.set(i, (x) => res(x.result)); ws.send(JSON.stringify({ id: i, method: m, params: p })); });
const ev = (expression) => send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }).then((r) => (r.result || {}).value);

const out = await ev(`(() => {
  const res = { vw: window.innerWidth, vh: window.innerHeight, panels: [], composer: null, thinking: null };
  // 1. Any top-level region occupying the right half?
  const walk = (el, depth) => {
    if (depth > 6 || !el.getBoundingClientRect) return;
    const r = el.getBoundingClientRect();
    if (r.width > 300 && r.left > window.innerWidth * 0.45 && el.children.length >= 0) {
      const cls = (typeof el.className === 'string' ? el.className : '').slice(0, 70);
      if (cls && r.width > 350) res.panels.push({ cls, left: Math.round(r.left), w: Math.round(r.width), h: Math.round(r.height) });
    }
    for (const c of el.children) walk(c, depth + 1);
  };
  walk(document.body, 0);
  res.panels = res.panels.slice(-14);
  // 2. Composer textarea vs container vertical alignment
  const ta = document.querySelector('form.composer textarea');
  if (ta) {
    const t = ta.getBoundingClientRect();
    let p = ta.parentElement, chain = [];
    while (p && chain.length < 4) { const pr = p.getBoundingClientRect(); chain.push({ cls: (typeof p.className === 'string' ? p.className : '').slice(0, 50), top: Math.round(pr.top), h: Math.round(pr.height), disp: getComputedStyle(p).display, ai: getComputedStyle(p).alignItems }); p = p.parentElement; }
    res.composer = { taTop: Math.round(t.top), taH: Math.round(t.height), chain };
  }
  // 3. Thinking content scroll state
  const tc = document.querySelector('.thinkingContent');
  if (tc) res.thinking = { h: Math.round(tc.clientHeight), scrollH: tc.scrollHeight, top: tc.scrollTop, maxed: tc.scrollTop + tc.clientHeight >= tc.scrollHeight - 4, overflowY: getComputedStyle(tc).overflowY };
  return JSON.stringify(res, null, 1);
})()`);
console.log(out);
process.exit(0);
