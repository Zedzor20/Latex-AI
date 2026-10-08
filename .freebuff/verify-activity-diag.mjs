/** One-prompt diagnostic: send and watch full snapshots every second. */
const PORT = 9223;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const r = await fetch(`http://127.0.0.1:${PORT}/json/list`);
const list = await r.json();
const page = list.find((t) => t.type === "page");
const ws = new WebSocket(page.webSocketDebuggerUrl);
let id = 0;
const pend = new Map();
ws.onmessage = (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); }
};
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
const send = (method, params) => new Promise((res) => { const i = ++id; pend.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async (expression) => {
  const out = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
  return out.result?.result?.value;
};
await send("Runtime.enable", {});

const SNAP = `(() => {
  const ta = document.querySelector('textarea[placeholder="Ask Latex anything..."]');
  const live = document.querySelector('.activityCodexTitle');
  const thinking = document.querySelector('.activityThinking');
  const err = document.querySelector('.errorCard .errorMessage');
  const msgs = document.querySelectorAll('.message');
  const last = msgs[msgs.length - 1];
  return {
    taValue: ta ? ta.value.slice(0, 60) : 'NO-TA',
    live: live ? live.textContent : null,
    thinking: thinking ? thinking.textContent : null,
    err: err ? err.textContent.slice(0,150) : null,
    msgCount: msgs.length,
    lastRole: last ? last.className : null,
    bodyLen: document.body.innerText.length,
    view: (document.querySelector('.chat') ? 'chat' : '') + (document.querySelector('.chatEmpty') ? '/empty' : '') + (document.querySelector('.settings') ? '/settings' : '')
  };
})()`;

console.log("BOOT:", JSON.stringify(await ev(SNAP)));
const sent = await ev(`(() => {
  const ta = document.querySelector('textarea[placeholder="Ask Latex anything..."]');
  if (!ta) return 'no-ta';
  ta.focus();
  const set = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
  set.call(ta, 'Reply with just the word OK');
  ta.dispatchEvent(new Event('input', { bubbles: true }));
  ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true }));
  return 'sent';
})()`);
console.log("SEND RESULT:", sent);
for (let i = 0; i < 40; i++) {
  await sleep(1000);
  const s = await ev(SNAP);
  console.log(`t+${i + 1}s`, JSON.stringify(s));
  if (s && s.live && /Request failed/.test(s.live)) break;
  if (i > 5 && s && !s.live && !s.thinking && /OK/.test(s.taValue || "x")) { /* keep watching */ }
}
process.exit(0);
