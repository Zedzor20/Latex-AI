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
  const modeBtns = [...document.querySelectorAll('.modeToggleBtn')].map(b => ({ t: b.textContent.trim(), active: b.classList.contains('active') }));
  const rows = [...document.querySelectorAll('.recentRow')].map(r => (r.querySelector('.recentTitle') || { textContent: r.textContent }).textContent.trim().slice(0, 55));
  const sidebar = document.querySelector('.sidebar, aside');
  return JSON.stringify({
    modeBtns,
    nRows: rows.length,
    rows,
    sidebarClass: sidebar ? sidebar.className : 'none',
    collapsed: Boolean(document.querySelector('.sidebar.collapsed, aside.collapsed, .sidebarCollapsed')),
    expandBtn: Boolean(document.querySelector('[title*="xpand"], [title*="ollapse"], .sidebarCollapseBtn'))
  });
})()`;
const o = await send('Runtime.evaluate', { expression: expr, returnByValue: true });
console.log(o.result.result.value);
ws.close();
