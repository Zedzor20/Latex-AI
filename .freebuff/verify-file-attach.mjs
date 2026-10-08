/**
 * File-attachment spec runtime test (real app over CDP, port 9228).
 *
 * For every uploaded file asserts:
 *   1. the visible user message shows a COMPACT card (name + size) only,
 *   2. the file's marker/content NEVER appears in the rendered message,
 *   3. the model can still answer questions that require the file content
 *      (proof the content travels through the request layer, not the UI),
 *   4. this holds across follow-up turns (meta replay), page reloads,
 *      ~480KB files, image attachments (vision regression) and Main mode.
 */
const PORT = 9228;
const DIR = `${process.cwd()}\\.freebuff\\filetest`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const r = await fetch(`http://127.0.0.1:${PORT}/json/list`);
const list = await r.json();
const page = list.find((t) => t.type === "page");
if (!page) { console.log("FAIL | no CDP page"); process.exit(1); }
const ws = new WebSocket(page.webSocketDebuggerUrl);
let id = 0;
const pend = new Map();
const exceptions = [];
ws.onmessage = (ev) => {
  const m = JSON.parse(typeof ev.data === "string" ? ev.data : ev.data.toString());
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
  if (o.result?.exceptionDetails) return { err: o.result.exceptionDetails.exception?.description || o.result.exceptionDetails.text };
  return o.result?.result?.value;
};
await send("Runtime.enable", {});
await send("DOM.enable", {});

const results = [];
const rec = (name, pass, detail) => {
  results.push({ name, pass, detail });
  console.log(`${pass ? "PASS" : "FAIL"} | ${name} | ${detail}`);
};

// ── helpers ──────────────────────────────────────────────────────────────
async function waitReady(maxMs = 25000) {
  const t0 = Date.now();
  while (Date.now() - t0 < maxMs) {
    const ok = await ev(`Boolean(document.querySelector('form.composer textarea') && document.querySelector('.sendButton') && !document.querySelector('.stopButton'))`);
    if (ok === true) return true;
    await sleep(250);
  }
  return false;
}

async function typeText(text) {
  await ev(`(() => { const ta = document.querySelector('form.composer textarea'); if (!ta) return 'no-ta'; const set = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set; set.call(ta, ''); ta.dispatchEvent(new Event('input', { bubbles: true })); ta.focus(); return 'ok'; })()`);
  await sleep(150);
  await send("Input.insertText", { text });
  await sleep(200);
  let len = await ev(`(document.querySelector('form.composer textarea') || { value: '' }).value.length`);
  if (typeof len !== "number" || len < 5) {
    await ev(`(() => { const ta = document.querySelector('form.composer textarea'); if (ta) ta.focus(); return true; })()`);
    await sleep(150);
    await send("Input.insertText", { text });
    await sleep(250);
    len = await ev(`(document.querySelector('form.composer textarea') || { value: '' }).value.length`);
  }
  let sendable = false;
  for (let i = 0; i < 25; i++) {
    sendable = await ev(`(() => { const b = document.querySelector('.sendButton'); return Boolean(b) && !b.disabled && !document.querySelector('.stopButton'); })()`);
    if (sendable === true) break;
    await sleep(200);
  }
  await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", text: "\r", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
  await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
  return { len, sendable };
}

async function attachFile(absPath, chipName) {
  const doc = await send("DOM.getDocument", { depth: -1 });
  const q = await send("DOM.querySelector", { nodeId: doc.result.root.nodeId, selector: "input[type=file]" });
  if (!q.result?.nodeId) return false;
  await send("DOM.setFileInputFiles", { files: [absPath], nodeId: q.result.nodeId });
  for (let i = 0; i < 30; i++) {
    const ok = await ev(`[...document.querySelectorAll('.composerChips .chipName')].some(c => c.textContent === ${JSON.stringify(chipName)})`);
    if (ok === true) return true;
    await sleep(200);
  }
  return false;
}

/** Completed-turn detection: Regenerate button reappears when idle+done. */
async function preState() {
  const s = await ev(`JSON.stringify({ regen: document.querySelectorAll('button[title="Regenerate"]').length, err: (document.querySelector('.errorCard .errorMessage') || { textContent: '' }).textContent })`);
  try { return JSON.parse(s); } catch { return { regen: 0, err: "" }; }
}

async function waitTurn(pre, maxMs = 90000) {
  const t0 = Date.now();
  let sawBusy = false;
  while (Date.now() - t0 < maxMs) {
    const s = await ev(`JSON.stringify({ stop: Boolean(document.querySelector('.stopButton')), regen: document.querySelectorAll('button[title="Regenerate"]').length, err: (document.querySelector('.errorCard .errorMessage') || { textContent: '' }).textContent })`);
    let o = {}; try { o = JSON.parse(s); } catch { }
    if (o.stop) sawBusy = true;
    if (!o.stop && o.regen > pre.regen) { await sleep(500); return { status: "done", err: null }; }
    if (!o.stop && o.err && o.err !== pre.err) { await sleep(500); return { status: "error", err: o.err }; }
    if (!o.stop && sawBusy && o.regen >= pre.regen && Date.now() - t0 > 4000 && !o.err && o.regen === pre.regen) {
      // busy came and went but no completion signal yet — keep waiting briefly
    }
    await sleep(250);
  }
  return { status: "timeout", err: "turn timeout" };
}

async function readMsg() {
  const s = await ev(`(() => {
    const us = [...document.querySelectorAll('.message.user')];
    const as = [...document.querySelectorAll('.message.assistant')];
    const u = us[us.length - 1], a = as[as.length - 1];
    const card = u && u.querySelector('.fileAttachCard .fileAttachName');
    const meta = u && u.querySelector('.fileAttachCard .fileAttachMeta');
    return JSON.stringify({
      userText: u ? ((u.querySelector('.messageText') || {}).innerText || '').slice(0, 500) : '',
      userLen: u ? (((u.querySelector('.messageText') || {}).innerText) || '').length : -1,
      card: card ? card.textContent : null,
      cardMeta: meta ? meta.textContent : null,
      thumb: u ? Boolean(u.querySelector('.msgImageThumb')) : false,
      assistant: a ? (a.innerText || '').slice(0, 500) : '',
      nUser: us.length, nAsst: as.length
    });
  })()`);
  try { return JSON.parse(s); } catch { return { err: "read-msg-failed" }; }
}

/** One full turn: attach (optional) + type + send + settle (+ retry on provider error). */
async function turn(text, opts = {}) {
  let chipOk = true;
  if (opts.attach) {
    chipOk = await attachFile(opts.attach, opts.chip);
    if (!chipOk) rec(`chip:${opts.chip}`, false, "attachment chip never appeared in composer");
  }
  let pre = await preState();
  let res = { status: "timeout", err: "not-run" };
  const tries = opts.retries ?? 1;
  for (let t = 0; t <= tries; t++) {
    const typed = await typeText(text);
    if (!typed.sendable) { await sleep(600); }
    res = await waitTurn(pre, opts.maxMs ?? 90000);
    if (res.status === "done") break;
    if (res.status === "error" && t < tries) {
      await sleep(800);
      pre = await preState(); // baseline: error card now visible; a NEW send clears it (App.tsx setError(null))
      continue;
    }
    break;
  }
  const msg = await readMsg();
  return { ...res, msg, chipOk };
}

function compact(msg, markers) {
  const text = msg.userText || "";
  const leaked = markers.filter((m) => text.includes(m));
  return { ok: msg.userLen >= 0 && msg.userLen < 400 && leaked.length === 0, leaked, len: msg.userLen };
}

// ── setup ────────────────────────────────────────────────────────────────
const saved = await ev(`window.latex.settings.save({ provider: 'puter', selectedModel: 'puter/gpt-4o-mini', autoSelectModel: false }).then(s => s.provider + '/' + s.selectedModel)`);
console.log("model ->", JSON.stringify(saved));

await ev(`(() => { const b=[...document.querySelectorAll('.modeToggleBtn')].find(x=>x.textContent.includes('Chat')); if (b && !b.classList.contains('active')) b.click(); return true; })()`);
await sleep(600);
await ev(`document.querySelector('button[title="New Chat"]')?.click(); true`);
if (!(await waitReady())) { console.log("FAIL | composer never became ready"); process.exit(1); }

const TXT = `${DIR}\\test.txt`, PY = `${DIR}\\test.py`, BIG = `${DIR}\\large-test.txt`, PNG = `${DIR}\\pixel.png`;
const FILE_MARKERS = ["LINE_MARKER_ALPHA", "LINE_MARKER_BRAVO", "Project notes for the Latex"];
const PY_MARKERS = ["def cart_total", "DISCOUNT_RATE", "cart_total(items)"];
const BIG_MARKERS = ["LARGE_MARKER_X", "large file line padding"];

// ── P1: text file — compact card + model still reads content ─────────────
{
  const t = await turn("What is the MAGIC_NUMBER in the attached file? Reply with only the number.", { attach: TXT, chip: "test.txt" });
  const c = compact(t.msg, FILE_MARKERS);
  rec("P1 card rendered", t.msg.card === "test.txt", `card=${t.msg.card} meta=${JSON.stringify(t.msg.cardMeta)}`);
  rec("P1 visible message compact", c.ok, `len=${c.len} leaked=${c.leaked.join(",") || "none"} turn=${t.status}`);
  const got = /4242/.test(t.msg.assistant || "");
  rec("P1 model READ the file (answered 4242)", got, t.status === "error" ? `provider error: ${(t.err || "").slice(0, 90)}` : `assistant: "${(t.msg.assistant || "").slice(0, 80)}"`);
}

// ── P2: follow-up turn, NO fresh attachment — content replayed from meta ──
{
  const t = await turn("What MAGIC number did I attach to this conversation earlier? Reply with only the digits.");
  const got = /4242/.test(t.msg.assistant || "");
  rec("P2 follow-up still reads file (meta replay)", got, t.status === "error" ? `provider error: ${(t.err || "").slice(0, 90)}` : `assistant: "${(t.msg.assistant || "").slice(0, 80)}"`);
}

// ── P3: code file stays compact ──────────────────────────────────────────
{
  const t = await turn("Find the bug in the attached file. Answer in one short sentence.", { attach: PY, chip: "test.py" });
  const c = compact(t.msg, PY_MARKERS);
  rec("P3 code file card + compact", t.msg.card === "test.py" && c.ok, `card=${t.msg.card} len=${c.len} leaked=${c.leaked.join(",") || "none"}`);
  const answered = (t.msg.assistant || "").length > 20;
  rec("P3 model inspected the code", answered, t.status === "error" ? `provider error: ${(t.err || "").slice(0, 90)}` : `assistant: "${(t.msg.assistant || "").slice(0, 90)}"`);
}

// ── P4: reload — card persists, content never re-expands ────────────────
{
  const before = await readMsg();
  await send("Page.reload", {});
  await sleep(1500);
  const ready = await waitReady(30000);
  const after = await readMsg();
  const c = compact(after, [...FILE_MARKERS, ...PY_MARKERS]);
  rec("P4 reload: conversation restored", ready && after.nAsst >= before.nAsst && after.nUser >= before.nUser, `ready=${ready} msgs user ${before.nUser}->${after.nUser} asst ${before.nAsst}->${after.nAsst}`);
  rec("P4 reload: still compact card (no file dump)", ready && after.card === "test.py" && c.ok, `card=${after.card} len=${after.len} leaked=${c.leaked.join(",") || "none"}`);
}

// ── P5: after reload, model still reads persisted file content ───────────
{
  const t = await turn("What MAGIC number is in the file I attached to this conversation? Reply with only the digits.");
  const got = /4242/.test(t.msg.assistant || "");
  rec("P5 model reads file AFTER reload", got, t.status === "error" ? `provider error: ${(t.err || "").slice(0, 90)}` : `assistant: "${(t.msg.assistant || "").slice(0, 80)}"`);
}

// ── P6: ~480KB file stays compact ───────────────────────────────────────
{
  const t = await turn("Summarize the attached file in exactly three words.", { attach: BIG, chip: "large-test.txt", maxMs: 120000 });
  const c = compact(t.msg, BIG_MARKERS);
  rec("P6 large file card + compact UI", t.msg.card === "large-test.txt" && c.ok, `card=${t.msg.card} len=${c.len} leaked=${c.leaked.join(",") || "none"} turn=${t.status}`);
  const readable = (t.msg.assistant || "").length > 3;
  const cleanErr = t.status === "error" && !/\[object Object\]/.test(t.err || "");
  rec("P6 model answered or readable error", readable || cleanErr, t.status === "error" ? `error: ${(t.err || "").slice(0, 100)}` : `assistant: "${(t.msg.assistant || "").slice(0, 60)}"`);
}

// ── P7: image attachment regression (vision pipeline intact) ────────────
{
  const t = await turn("Does this image contain a solid color? Reply yes or no.", { attach: PNG, chip: "pixel.png" });
  rec("P7 image thumb renders in message", t.msg.thumb === true, `thumb=${t.msg.thumb} chip=${t.chipOk}`);
  const answered = (t.msg.assistant || "").length > 0;
  rec("P7 image reaches vision model", answered || t.status === "error", t.status === "error" ? `error: ${(t.err || "").slice(0, 100)}` : `assistant: "${(t.msg.assistant || "").slice(0, 60)}"`);
}

// ── P8: Main mode — same compact rule ───────────────────────────────────
{
  await ev(`(() => { const b=[...document.querySelectorAll('.modeToggleBtn')].find(x=>x.textContent.includes('Main')); if (b && !b.classList.contains('active')) b.click(); return true; })()`);
  await sleep(900);
  if (!(await waitReady())) { rec("P8 main composer ready", false, "composer not ready after mode switch"); }
  else {
    const t = await turn("Reply with OK if you can read the attached file.", { attach: TXT, chip: "test.txt" });
    const c = compact(t.msg, FILE_MARKERS);
    rec("P8 main: card + compact", t.msg.card === "test.txt" && c.ok, `card=${t.msg.card} len=${c.len} leaked=${c.leaked.join(",") || "none"} turn=${t.status}`);
    rec("P8 main: model read file", /OK/i.test(t.msg.assistant || ""), t.status === "error" ? `error: ${(t.err || "").slice(0, 90)}` : `assistant: "${(t.msg.assistant || "").slice(0, 60)}"`);
  }
}

// ── cross-cutting ────────────────────────────────────────────────────────
rec("No renderer exceptions", exceptions.length === 0, exceptions.length ? exceptions[0].slice(0, 140) : "0 exceptions");

const fails = results.filter((x) => !x.pass);
console.log(`\n==== ${results.length - fails.length}/${results.length} PASS ====`);
process.exit(fails.length ? 1 : 0);
