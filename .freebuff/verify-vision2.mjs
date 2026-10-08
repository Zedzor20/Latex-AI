/**
 * Vision test v2 — force the model via real IPC immediately before each
 * send (the desktop window is shared and keeps changing provider/mode).
 * 1. New Chat → attach png → "Describe what you see."  → expect [Vision]
 *    log AND an answer describing the actual image.
 * 2. Follow-up (no new image) → image replayed ([Vision] log again).
 * 3. Text-only turn → no [Vision] overhead.
 */
const PORT = 9224;
const IMAGE = "C:\\Users\\user\\AppData\\Local\\Temp\\freebuff-desktop-pastes\\paste-1789837005920-9052.png";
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

// 0) Force the vision-capable model through the REAL settings IPC
const saved = await ev(`window.latex.settings.save({ provider: 'gemini', selectedModel: 'models/gemini-flash-latest', autoSelectModel: false }).then(s => s.provider + '/' + s.selectedModel)`);
console.log("settings forced via IPC:", saved);
const verify = await ev(`window.latex.settings.get().then(s => s.provider + '/' + s.selectedModel)`);
console.log("main-process settings now:", verify);

// 1) New Chat
console.log("newChat:", await ev(`(() => {
  const btn = Array.from(document.querySelectorAll('.sidebar button, .sidebar [role=button]')).find(b => (b.textContent || '').includes('New Chat'));
  if (btn) { btn.click(); return 'clicked'; }
  return 'not-found';
})()`));
await sleep(1200);

// 2) Ensure Chat mode
await ev(`(() => { const b = document.querySelectorAll('.modeToggleBtn'); if (b[1] && !b[1].className.includes('active')) b[1].click(); return true; })()`);
await sleep(600);

// 3) Attach image
await send("DOM.enable", {});
const doc = await send("DOM.getDocument", { depth: -1 });
const q = await send("DOM.querySelector", { nodeId: doc.result.root.nodeId, selector: "input[type=file][accept*='image/']" });
await send("DOM.setFileInputFiles", { files: [IMAGE], nodeId: q.result.nodeId });
await sleep(1000);
console.log("chip:", JSON.stringify(await ev(`(document.querySelectorAll('.composerChips .chipThumb img').length)`)));

async function forceModel() {
  const s = await ev(`window.latex.settings.save({ provider: 'gemini', selectedModel: 'models/gemini-flash-latest', autoSelectModel: false }).then(x => x.provider + '/' + x.selectedModel)`);
  return s;
}

async function typeAndSend(text) {
  await ev(`(() => { const ta = document.querySelector('form.composer textarea'); const set = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set; set.call(ta, ''); ta.dispatchEvent(new Event('input', { bubbles: true })); ta.focus(); return true; })()`);
  await sleep(200);
  await send("Input.insertText", { text });
  await sleep(250);
  await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", text: "\r", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
  await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
}

async function waitTurn(beforeAssistant) {
  const start = Date.now();
  let msgSeen = false;
  let reason = null;
  while (Date.now() - start < 150000 && !reason) {
    await sleep(800);
    const s = await ev(`(() => {
      const assistants = document.querySelectorAll('.message.assistant').length;
      const sendBtn = Boolean(document.querySelector('.sendButton'));
      const err = document.querySelector('.errorCard .errorMessage');
      const live = document.querySelector('.activityCodexTitle');
      return { assistants, sendBtn, err: err ? err.textContent.slice(0, 160) : null, live: live ? live.textContent : null };
    })()`);
    if (!s || typeof s !== "object") continue;
    if (s.assistants > beforeAssistant) msgSeen = true;
    if (msgSeen && s.sendBtn) reason = "done";
    if (s.err && s.sendBtn && !s.live && msgSeen) reason = "error:" + s.err;
    if (s.err && s.sendBtn && !s.live && !msgSeen && Date.now() - start > 15000) reason = "error-nomsg:" + s.err;
  }
  await sleep(800);
  const last = await ev(`(() => {
    const a = document.querySelectorAll('.message.assistant');
    const l = a[a.length - 1];
    const t = l ? l.querySelector('.messageText') : null;
    return { text: t ? t.innerText.slice(0, 700) : null };
  })()`);
  return { reason: reason || "TIMEOUT", last };
}

console.log("\n=== TURN 1: image + describe ===");
await forceModel();
let beforeA = await ev(`document.querySelectorAll('.message.assistant').length`);
await typeAndSend("Describe what you see in this image. Mention the logo, design, and any visible text.");
const t1 = await waitTurn(beforeA);
console.log("T1:", JSON.stringify(t1));

console.log("\n=== TURN 2: follow-up, image must be replayed ===");
await forceModel();
beforeA = await ev(`document.querySelectorAll('.message.assistant').length`);
await typeAndSend("From the image earlier in this chat: what text is written on it? One short line only.");
const t2 = await waitTurn(beforeA);
console.log("T2:", JSON.stringify(t2));

console.log("\n=== TURN 3: plain text, no image overhead ===");
await forceModel();
beforeA = await ev(`document.querySelectorAll('.message.assistant').length`);
await typeAndSend("Reply with just the word OK.");
const t3 = await waitTurn(beforeA);
console.log("T3:", JSON.stringify(t3));

console.log("\nEXCEPTIONS:", exceptions.length, JSON.stringify(exceptions.slice(0, 5)));
process.exit(0);
