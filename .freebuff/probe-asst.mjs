const PORT = 9230;
const l = await (await fetch(`http://127.0.0.1:${PORT}/json/list`, { signal: AbortSignal.timeout(8000) })).json();
const p = l.find((t) => t.type === "page");
const ws = new WebSocket(p.webSocketDebuggerUrl);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
let i = 0;
const pend = new Map();
ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } };
const send = (m, q) => new Promise((res) => { const n = ++i; pend.set(n, res); ws.send(JSON.stringify({ id: n, method: m, params: q })); });
const expr = `(() => {
  const us = [...document.querySelectorAll('.message.user')];
  const as = [...document.querySelectorAll('.message.assistant')];
  const u = us[0];
  const sib = u ? u.nextElementSibling : null;
  return JSON.stringify({
    nUser: us.length, nAsst: as.length,
    userParent: u ? u.parentElement.className : '?',
    sibAfterUser: sib ? sib.className : 'null',
    asstLens: as.map(a => (a.innerText || '').length),
    asstTails: as.map(a => (a.innerText || '').slice(-120).replace(/\\n/g, ' | '))
  });
})()`;
const o = await send("Runtime.evaluate", { expression: expr, returnByValue: true });
console.log(o.result.result.value);
ws.close();
