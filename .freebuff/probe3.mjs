/** Probe 3: is React bound, and does a click reach React handlers? */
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
const ev = async (x) => {
  const o = await send("Runtime.evaluate", { expression: x, returnByValue: true, awaitPromise: true });
  return o.result?.result?.value ?? ("EXC:" + (o.result?.exceptionDetails?.text || "?"));
};
await send("Runtime.enable", {});

const REACT_PROBE = `(() => {
  const root = document.getElementById('root');
  const rootKeys = root ? Object.keys(root).filter(k => k.startsWith('__react')) : [];
  const btn = document.querySelector('.sendButton');
  const btnKeys = btn ? Object.keys(btn).filter(k => k.startsWith('__react')) : [];
  const pk = btnKeys.find(k => k.startsWith('__reactProps'));
  const props = pk ? Object.keys(btn[pk]) : [];
  const form = document.querySelector('form.composer');
  const fk = form ? Object.keys(form).find(k => k.startsWith('__reactProps')) : null;
  const fProps = fk ? Object.keys(form[fk]) : [];
  const ta = document.querySelector('textarea[placeholder="Ask Latex anything..."]');
  const tk = ta ? Object.keys(ta).find(k => k.startsWith('__reactProps')) : null;
  const tProps = tk ? Object.keys(ta[tk]) : [];
  return { rootReactKeys: rootKeys.length, btnProps: props, formProps: fProps, taProps: tProps };
})()`;
console.log("react bound:", JSON.stringify(await ev(REACT_PROBE)));

const INSTRUMENT = `(() => {
  window.__log = [];
  document.addEventListener('click', (e) => window.__log.push(['doc-click', String(e.target.className), e.defaultPrevented]), false);
  document.addEventListener('submit', (e) => { e.preventDefault(); window.__log.push(['doc-submit', e.defaultPrevented]); }, false);
  window.__submitted = 0;
  document.addEventListener('submit', () => { window.__submitted++; }, false);
  const btn = document.querySelector('.sendButton');
  window.__before = btn.disabled;
  btn.click();
  return true;
})()`;
console.log("instrument:", JSON.stringify(await ev(INSTRUMENT)));
await sleep(1500);
console.log("log:", JSON.stringify(await ev(`window.__log`)));
console.log("submitted:", JSON.stringify(await ev(`window.__submitted`)));
const AFTER = `(() => {
  const btn = document.querySelector('.sendButton');
  const ta = document.querySelector('textarea[placeholder="Ask Latex anything..."]');
  const msgs = document.querySelectorAll('.message');
  const live = document.querySelector('.activityCodexTitle');
  return { before: window.__before, after: btn.disabled, ta: ta.value.slice(0, 50), count: msgs.length, live: live ? live.textContent : null };
})()`;
console.log("after:", JSON.stringify(await ev(AFTER)));
process.exit(0);
