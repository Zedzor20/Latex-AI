/** Probe: type via CDP Input.insertText, check sendButton state, press real Enter. */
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
  return out.result?.result?.value ?? out.result?.exceptionDetails?.text;
};
await send("Runtime.enable", {});

// Focus + clear composer
console.log("focus:", await ev(`(() => {
  const ta = document.querySelector('textarea[placeholder="Ask Latex anything..."]');
  if (!ta) return 'no-ta';
  const set = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
  set.call(ta, '');
  ta.dispatchEvent(new Event('input', { bubbles: true }));
  ta.focus();
  return 'focused';
})()`));
await sleep(300);
console.log("btn before:", await ev(`(document.querySelector('.sendButton')||{}).disabled`));

// Type for real via CDP
await send("Input.insertText", { text: "Reply with just the word OK" });
await sleep(400);
const probe = await ev(`(() => {
  const ta = document.querySelector('textarea[placeholder="Ask Latex anything..."]');
  const btn = document.querySelector('.sendButton');
  return { ta: ta ? ta.value : null, btnDisabled: btn ? btn.disabled : 'no-btn' };
})()`);
console.log("after insertText:", JSON.stringify(probe));

// Real Enter
await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
await sleep(800);

for (let i = 0; i < 20; i++) {
  const s = await ev(`(() => {
    const live = document.querySelector('.activityCodexTitle');
    const think = document.querySelector('.activityThinking');
    const ta = document.querySelector('textarea[placeholder="Ask Latex anything..."]');
    const btn = document.querySelector('.sendButton');
    const msgs = document.querySelectorAll('.message');
    const lastRow = (() => { const a = document.querySelectorAll('.message.assistant'); const l = a[a.length-1]; const rr = l && l.querySelector('.msgActivityTitle'); return rr ? rr.textContent : null; })();
    const err = document.querySelector('.errorCard .errorMessage');
    return { live: live?live.textContent:null, think: think?think.textContent:null, ta: ta?ta.value.slice(0,40):null, btn: btn?btn.disabled:null, count: msgs.length, lastRow, err: err?err.textContent.slice(0,80):null };
  })()`);
  console.log(`t+${i}s`, JSON.stringify(s));
  if (s && s.live && /Request failed/.test(String(s.live))) break;
  if (i > 3 && s && s.lastRow && !s.live && !s.think) break;
  await sleep(1000);
}
process.exit(0);
