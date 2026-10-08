const PORT = 9230;
const l = await (await fetch(`http://127.0.0.1:${PORT}/json/list`, { signal: AbortSignal.timeout(6000) })).json();
const p = l.find((t) => t.type === "page");
const ws = new WebSocket(p.webSocketDebuggerUrl);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
let i = 0;
const pend = new Map();
ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } };
const send = (m, q) => new Promise((res) => { const n = ++i; pend.set(n, res); ws.send(JSON.stringify({ id: n, method: m, params: q })); });
const o = await send("Runtime.evaluate", {
  expression: `window.latex.ai.modelsForProvider('gemini').then(a => JSON.stringify(a.map(m => m.name).slice(0, 30))).catch(e => 'ERR:' + e.message)`,
  returnByValue: true,
  awaitPromise: true
});
console.log(o.result.result.value);
ws.close();
