/** Probe 4: what view is currently rendered? */
const PORT = 9223;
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
const ev = async (x) => {
  const o = await send("Runtime.evaluate", { expression: x, returnByValue: true });
  return o.result?.result?.value ?? ("EXC:" + JSON.stringify(o.result?.exceptionDetails || "?"));
};
const SNAP = `JSON.stringify({
  url: location.href,
  hasRoot: !!document.getElementById('root'),
  bodyLen: document.body ? document.body.innerText.length : -1,
  composers: document.querySelectorAll('form.composer').length,
  sendBtns: document.querySelectorAll('.sendButton').length,
  tas: document.querySelectorAll('textarea').length,
  taPlaceholders: Array.from(document.querySelectorAll('textarea')).map(t => t.placeholder || '(none)'),
  modeBtns: Array.from(document.querySelectorAll('.modeToggleBtn')).map(b => b.textContent + (b.className.includes('active') ? '*' : '')),
  activityPanels: document.querySelectorAll('.activityCodex').length,
  msgRows: document.querySelectorAll('.msgActivity').length,
  bodyHead: document.body.innerText.slice(0, 300)
})`;
console.log(await ev(SNAP));
process.exit(0);
