/** Probe 2: does the Enter keydown reach the document/React at all? */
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
    console.log("[EXC]", (d.exception?.description || d.text).split("\n")[0]);
  }
};
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
const send = (method, params) => new Promise((res) => { const i = ++id; pend.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async (expression) => {
  const out = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
  return out.result?.result?.value ?? ("EXCEPTION: " + (out.result?.exceptionDetails?.text || "?"));
};
await send("Runtime.enable", {});

// Install keydown/submit probes + check active element
console.log("install:", await ev(`(() => {
  window.__kd = []; window.__submitted = 0;
  document.addEventListener('keydown', (e) => { window.__kd.push([e.key, e.defaultPrevented, document.activeElement && document.activeElement.tagName + ':' + (document.activeElement.className||'')]); }, true);
  const form = document.querySelector('form.composer');
  if (form) form.addEventListener('submit', () => { window.__submitted++; });
  const ta = document.querySelector('textarea[placeholder="Ask Latex anything..."]');
  ta.focus();
  return { active: document.activeElement && document.activeElement.tagName, hasForm: !!form };
})()`));

await send("Input.insertText", { text: "Say hi" });
await sleep(300);
await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", text: "\r", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
await sleep(1000);

console.log("kd log:", JSON.stringify(await ev(`window.__kd`)));
console.log("submitted:", await ev(`window.__submitted`));
console.log("state:", await ev(`(() => {
  const ta = document.querySelector('textarea[placeholder="Ask Latex anything..."]');
  const btn = document.querySelector('.sendButton');
  return { ta: ta && ta.value, disabled: btn && btn.disabled, active: document.activeElement && document.activeElement.tagName + '.' + (document.activeElement.className||'') };
})()`));

// Try clicking the send button directly
console.log("click send:", await ev(`(() => {
  const btn = document.querySelector('.sendButton');
  if (!btn) return 'no-btn';
  btn.click();
  return 'clicked';
})()`));
await sleep(1200);
console.log("after click:", await ev(`(() => {
  const ta = document.querySelector('textarea[placeholder="Ask Latex anything..."]');
  const btn = document.querySelector('.sendButton');
  const live = document.querySelector('.activityCodexTitle');
  const think = document.querySelector('.activityThinking');
  const msgs = document.querySelectorAll('.message');
  return { ta: ta && ta.value, disabled: btn && btn.disabled, live: live && live.textContent, think: think && think.textContent, count: msgs.length, kd: window.__kd.length };
})()`));
console.log("exceptions:", exceptions.length, exceptions.slice(0, 3));
process.exit(0);
