/** Probe: after a genuine scroll-up during a live stream, who pulls back? */
const PORT = 9227;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const r = await fetch(`http://127.0.0.1:${PORT}/json/list`);
const list = await r.json();
const page = list.find((t) => t.type === "page");
const ws = new WebSocket(page.webSocketDebuggerUrl);
let id = 0;
const pend = new Map();
ws.onmessage = (ev) => { const m = JSON.parse(ev.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } };
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
const send = (method, params) => new Promise((res) => { const i = ++id; pend.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async (x) => {
  const o = await send("Runtime.evaluate", { expression: x, returnByValue: true, awaitPromise: true });
  if (o.result?.exceptionDetails) return { err: o.result.exceptionDetails.exception?.description || o.result.exceptionDetails.text };
  return o.result?.result?.value;
};
await send("Runtime.enable", {});

// install a scroll-event counter + state sampler
await ev(`(() => {
  const el = document.querySelector('.chatScroll');
  if (!el) return 'no-el';
  window.__sc = 0;
  el.addEventListener('scroll', () => { window.__sc = (window.__sc || 0) + 1; }, { passive: true });
  return 'installed';
})()`);

const snap = () => ev(`(() => {
  const el = document.querySelector('.chatScroll');
  if (!el) return { err: 'no-el' };
  return {
    top: Math.round(el.scrollTop),
    h: el.scrollHeight,
    c: el.clientHeight,
    dist: Math.round(el.scrollHeight - el.scrollTop - el.clientHeight),
    sc: window.__sc || 0,
    stop: Boolean(document.querySelector('.stopButton')),
  };
})()`);

// send a turn
await ev(`(() => { const ta = document.querySelector('form.composer textarea'); const set = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set; set.call(ta, ''); ta.dispatchEvent(new Event('input', { bubbles: true })); ta.focus(); return true; })()`);
await sleep(150);
await send("Input.insertText", { text: "Write a detailed 400-word paragraph about the history of aviation." });
await sleep(150);
await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", text: "\r", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });

for (let i = 0; i < 30; i++) { await sleep(150); const s = await snap(); if (s.stop) break; }
console.log("busy reached:", JSON.stringify(await snap()));

// scroll up
const up = await ev(`(() => { const el = document.querySelector('.chatScroll'); el.scrollTop = Math.max(0, el.scrollTop - 700); return Math.round(el.scrollHeight - el.scrollTop - el.clientHeight); })()`);
console.log("up → dist:", up);

for (let i = 0; i < 12; i++) {
  await sleep(80);
  const s = await snap();
  console.log(`t+${(i + 1) * 80}ms`, JSON.stringify(s));
}
process.exit(0);
