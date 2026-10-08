const PORT = 9223;
const r = await fetch(`http://127.0.0.1:${PORT}/json/list`);
const list = await r.json();
const page = list.find((t) => t.type === "page");
const ws = new WebSocket(page.webSocketDebuggerUrl);
let id = 0; const pend = new Map();
ws.onmessage = (ev) => { const m = JSON.parse(ev.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } };
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
const send = (method, params) => new Promise((res) => { const i = ++id; pend.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async (x) => { const o = await send("Runtime.evaluate", { expression: x, returnByValue: true, awaitPromise: true }); return o.result?.result?.value ?? ("EXC:" + (o.result?.exceptionDetails?.text || "?")); };
await send("Runtime.enable", {});
const call = await ev(`window.latex.workspace.list().then(w => {
  if (!w || !w.length) return JSON.stringify({ skipped: 'no workspace' });
  return window.latex.mcp.callTool('get_workspace_info', {}, w[0]).then(res => JSON.stringify(res).slice(0, 600));
})`);
console.log("MCP get_workspace_info:", call);
process.exit(0);
