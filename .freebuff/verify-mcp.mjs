/** Verify MCP surface: listTools + a safe no-approval tool call (workspace_info). */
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
  const o = await send("Runtime.evaluate", { expression: x, returnByValue: true, awaitPromise: true });
  return o.result?.result?.value ?? ("EXC:" + (o.result?.exceptionDetails?.text || "?"));
};
await send("Runtime.enable", {});

// 1) tools/list
const tools = await ev(`window.latex.mcp.listTools(true, 'full').then(t => JSON.stringify({ count: t.length, names: t.map(x => x.name).slice(0, 30), sample: t.find(x => x.name === 'create_file') }))`);
console.log("MCP listTools:", tools);

// 2) a harmless read-only call: workspace info (no approval needed)
const call = await ev(`window.latex.workspace.list().then(ws => {
  if (!ws || ws.length === 0) return JSON.stringify({ skipped: 'no workspace' });
  return window.latex.mcp.callTool('workspace_info', {}, ws[0]).then(res => JSON.stringify(res).slice(0, 500));
})`);
console.log("MCP callTool workspace_info:", call);

process.exit(0);
