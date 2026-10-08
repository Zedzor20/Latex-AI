/** Probe 5: reload → send one prompt immediately → watch activity. */
const PORT = 9223;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const r = await fetch(`http://127.0.0.1:${PORT}/json/list`);
const list = await r.json();
const page = list.find((t) => t.type === "page");
const ws = new WebSocket(page.webSocketDebuggerUrl);
let id = 0;
const pend = new Map();
const exceptions = [];
ws.onmessage = (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); return; }
  if (m.method === "Runtime.exceptionThrown") {
    const d = m.params?.exceptionDetails || {};
    exceptions.push(d.exception?.description || d.text);
  }
};
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
const send = (method, params) => new Promise((res) => { const i = ++id; pend.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async (x) => {
  const o = await send("Runtime.evaluate", { expression: x, returnByValue: true, awaitPromise: true });
  return o.result?.result?.value ?? ("EXC:" + (o.result?.exceptionDetails?.text || "?"));
};
await send("Runtime.enable", {});

// Reload the renderer
await send("Page.reload", {});
let ready = false;
for (let i = 0; i < 40; i++) {
  await sleep(500);
  const ok = await ev(`!!document.querySelector('form.composer textarea')`);
  if (ok === true) { ready = true; break; }
}
console.log("reloaded, composer ready:", ready);
if (!ready) process.exit(1);
await sleep(1500);

const boot = await ev(`(() => {
  const banner = document.querySelector('.banner, .noKeyBanner, .topbarBanner');
  const msgs = document.querySelectorAll('.message');
  return { count: msgs.length, banner: banner ? banner.textContent.slice(0, 80) : null, bodyHasNoKey: document.body.innerText.includes('No API key') };
})()`);
console.log("boot:", JSON.stringify(boot));

// Focus + type + Enter (all real input events)
await ev(`document.querySelector('form.composer textarea').focus()`);
await send("Input.insertText", { text: "Reply with just the word OK" });
await sleep(300);
await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", text: "\r", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
console.log("sent Enter");

for (let i = 0; i < 45; i++) {
  await sleep(1000);
  const s = await ev(`(() => {
    const ta = document.querySelector('form.composer textarea');
    const btn = document.querySelector('.sendButton');
    const live = document.querySelector('.activityCodexTitle');
    const think = document.querySelector('.activityThinking');
    const msgs = document.querySelectorAll('.message');
    const last = document.querySelectorAll('.message.assistant');
    const lastOne = last[last.length - 1];
    const row = lastOne ? lastOne.querySelector('.msgActivityTitle') : null;
    const err = document.querySelector('.errorCard .errorMessage');
    const banner = document.body.innerText.includes('No API key');
    return { ta: ta ? ta.value.slice(0, 40) : null, btn: btn ? btn.disabled : null, live: live ? live.textContent : null, think: think ? 'yes' : null, count: msgs.length, row: row ? row.textContent : null, err: err ? err.textContent.slice(0, 120) : null, noKey: banner };
  })()`);
  console.log(`t+${i + 1}s`, JSON.stringify(s));
  if (s.live && /Request failed/.test(String(s.live))) break;
  if (i > 4 && s.row && !s.live && !s.think) break;
}
console.log("exceptions:", exceptions.length, exceptions.slice(0, 5));
process.exit(0);
