/**
 * End-to-end vision pipeline test (CDP).
 * 1. Chat mode → attach a REAL png via DOM.setFileInputFiles
 * 2. "Describe what you see in this image." → expect [Vision] log + a reply
 *    that actually describes the image
 * 3. Follow-up prompt (no new image) → image MUST be replayed ([Vision] log)
 * 4. /clear + text-only prompt → no [Vision] log (no overhead for plain text)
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

// Wait for composer
let ready = false;
for (let i = 0; i < 40; i++) {
  await sleep(500);
  if ((await ev(`!!document.querySelector('form.composer textarea')`)) === true) { ready = true; break; }
}
console.log("composer ready:", ready);
if (!ready) process.exit(1);

// Switch to Chat mode
await ev(`(() => { const b = document.querySelectorAll('.modeToggleBtn'); if (b[1]) b[1].click(); return true; })()`);
await sleep(800);
console.log("mode:", await ev(`(document.querySelector('.modeToggleBtn.active')||{}).textContent`));

// Attach the image via CDP file input
await send("DOM.enable", {});
const doc = await send("DOM.getDocument", { depth: -1 });
const q = await send("DOM.querySelector", { nodeId: doc.result.root.nodeId, selector: "input[type=file][accept*='image/']" });
console.log("file input nodeId:", q.result?.nodeId);
if (!q.result?.nodeId) { console.log("FATAL: no file input"); process.exit(1); }
await send("DOM.setFileInputFiles", { files: [IMAGE], nodeId: q.result.nodeId });
await sleep(1200);
const chip = await ev(`(() => {
  const thumb = document.querySelector('.composerChips .chipThumb img');
  return { attached: Boolean(thumb), src: thumb ? thumb.src.slice(0, 40) : null, chips: document.querySelectorAll('.composerChips .chip').length };
})()`);
console.log("attachment chip:", JSON.stringify(chip));
if (!chip || !chip.attached) { console.log("FATAL: image chip did not appear"); process.exit(1); }

async function typeAndSend(text) {
  await ev(`(() => { const ta = document.querySelector('form.composer textarea'); const set = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set; set.call(ta, ''); ta.dispatchEvent(new Event('input', { bubbles: true })); ta.focus(); return true; })()`);
  await sleep(200);
  await send("Input.insertText", { text });
  await sleep(250);
  await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", text: "\r", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
  await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
}

async function waitTurn(beforeCount) {
  // Wait for activity panel to appear then clear (or error)
  let saw = false;
  const start = Date.now();
  let reason = null;
  while (Date.now() - start < 120000 && !reason) {
    await sleep(700);
    const s = await ev(`(() => {
      const live = document.querySelector('.activityCodexTitle');
      const count = document.querySelectorAll('.message').length;
      const err = document.querySelector('.errorCard .errorMessage');
      return { live: live ? live.textContent : null, count, err: err ? err.textContent.slice(0, 140) : null };
    })()`);
    if (!s || typeof s !== "object") continue;
    if (s.live) { saw = true; if (/Request failed|Stopped/.test(s.live)) reason = "outcome:" + s.live; }
    if (saw && !s.live) reason = "done";
    if (!saw && s.count > beforeCount && Date.now() - start > 30000) reason = "done-no-panel";
    if (s.err && s.count > beforeCount) reason = "error:" + s.err;
  }
  await sleep(1500);
  const last = await ev(`(() => {
    const a = document.querySelectorAll('.message.assistant');
    const l = a[a.length - 1];
    const t = l ? l.querySelector('.messageText') : null;
    const row = l ? l.querySelector('.msgActivityTitle') : null;
    return { text: t ? t.innerText.slice(0, 600) : null, row: row ? row.textContent : null, count: document.querySelectorAll('.message').length };
  })()`);
  return { reason: reason || "TIMEOUT", saw, last };
}

console.log("\n=== STEP 1: image + describe prompt ===");
let before = await ev(`document.querySelectorAll('.message').length`);
await typeAndSend("Describe what you see in this image. Mention any text or logos visible.");
const t1 = await waitTurn(before);
console.log("turn1:", JSON.stringify(t1));

console.log("\n=== STEP 2: follow-up prompt (image must be replayed) ===");
before = await ev(`document.querySelectorAll('.message').length`);
await typeAndSend("Without describing it again, answer: what text was written on the image? One short line.");
const t2 = await waitTurn(before);
console.log("turn2:", JSON.stringify(t2));

console.log("\n=== STEP 3: /clear then text-only (no image overhead) ===");
before = await ev(`document.querySelectorAll('.message').length`);
await typeAndSend("/clear");
await sleep(1500);
before = await ev(`document.querySelectorAll('.message').length`);
await typeAndSend("Reply with just the word OK.");
const t3 = await waitTurn(before);
console.log("turn3:", JSON.stringify(t3));

console.log("\n=== RENDERER EXCEPTIONS:", exceptions.length, JSON.stringify(exceptions.slice(0, 5)));
process.exit(0);
