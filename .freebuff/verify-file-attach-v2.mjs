/**
 * File-attachment spec — CLEAN run v2 (CDP port 9230).
 *
 * v1 was contaminated by a human using the app mid-run (busy-guard swallowed
 * sends, reload restored THEIR conversation). v2 isolates every phase:
 *   - idle-wait before each send (never race a human's generation),
 *   - New Chat per phase (isolated conversation, exact message counts),
 *   - assertions scoped to MY message by unique needle, never "last message",
 *   - reload phase re-selects MY conversation from Recents by title.
 *
 * Phases:
 *   A  attach test.txt → compact card + model answers MAGIC 4242
 *   B  follow-up, NO fresh attachment → replayed from meta → 4242
 *   C  attach test.py → compact card, no source in UI, model inspects
 *   D  reload → MY conv restored, card survives from DISK, then replay → 4242
 *   E  ~480KB file → chip accepted (4MB gate), card + size + partial, compact
 *   F  zero renderer exceptions
 */
const PORT = 9230;
const DIR = `${process.cwd()}\\.freebuff\\filetest`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const r = await fetch(`http://127.0.0.1:${PORT}/json/list`, { signal: AbortSignal.timeout(8000) });
const list = await r.json();
const page = list.find((t) => t.type === "page");
if (!page) { console.log("FAIL | no CDP page"); process.exit(1); }
const ws = new WebSocket(page.webSocketDebuggerUrl);
let id = 0;
const pend = new Map();
const exceptions = [];
ws.onmessage = (e) => {
  const m = JSON.parse(typeof e.data === "string" ? e.data : e.data.toString());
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
async function waitReady(maxMs = 30000) {
  const t0 = Date.now();
  while (Date.now() - t0 < maxMs) {
    const ok = await ev(`Boolean(document.querySelector('form.composer textarea') && document.querySelector('.sendButton') && !document.querySelector('.stopButton'))`);
    if (ok === true) return true;
    await sleep(250);
  }
  return false;
}

/** True once the app has been idle (no Stop button) for ~1.2s. */
async function idleWait(maxMs = 45000) {
  const t0 = Date.now();
  let stable = 0;
  while (Date.now() - t0 < maxMs) {
    const busy = await ev(`!!document.querySelector('.stopButton')`);
    if (busy === true) { stable = 0; } else { stable += 1; if (stable >= 4) return true; }
    await sleep(300);
  }
  return false;
}

async function newChat() {
  await ev(`document.querySelector('button[title="New Chat"]')?.click(); true`);
  return await waitReady();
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

async function preState() {
  const s = await ev(`JSON.stringify({ regen: document.querySelectorAll('button[title="Regenerate"]').length, err: (document.querySelector('.errorCard .errorMessage') || { textContent: '' }).textContent })`);
  try { return JSON.parse(s); } catch { return { regen: 0, err: "" }; }
}

async function waitTurn(pre, maxMs = 90000) {
  const t0 = Date.now();
  while (Date.now() - t0 < maxMs) {
    const s = await ev(`JSON.stringify({ stop: Boolean(document.querySelector('.stopButton')), regen: document.querySelectorAll('button[title="Regenerate"]').length, err: (document.querySelector('.errorCard .errorMessage') || { textContent: '' }).textContent })`);
    let o = {}; try { o = JSON.parse(s); } catch { }
    if (!o.stop && o.regen > pre.regen) { await sleep(500); return { status: "done", err: null }; }
    if (!o.stop && o.err && o.err !== pre.err) { await sleep(500); return { status: "error", err: o.err }; }
    await sleep(250);
  }
  return { status: "timeout", err: "turn timeout" };
}

/** Scope assertions to MY message (unique needle) + the assistant reply after it. */
async function findMsg(needle) {
  const s = await ev(`(() => {
    const us = [...document.querySelectorAll('.message.user')];
    const u = us.find(x => ((x.querySelector('.messageText') || {}).innerText || '').includes(${JSON.stringify(needle)}));
    if (!u) return JSON.stringify({ found: false, nUser: us.length });
    const card = u.querySelector('.fileAttachCard .fileAttachName');
    const meta = u.querySelector('.fileAttachCard .fileAttachMeta');
    let asst = '', n = u.nextElementSibling;
    while (n) { if (n.classList && n.classList.contains('assistant')) { asst = n.innerText || ''; break; } n = n.nextElementSibling; }
    const text = ((u.querySelector('.messageText') || {}).innerText || '');
    return JSON.stringify({
      found: true, nUser: us.length, len: text.length, text: text.slice(0, 300),
      card: card ? card.textContent : null, meta: meta ? meta.textContent : null,
      thumb: Boolean(u.querySelector('.msgImageThumb')), asst: asst.slice(0, 500)
    });
  })()`);
  try { return JSON.parse(s); } catch { return { found: false, err: "parse" }; }
}

async function sendPhase(needle, prompt, { attach, chip } = {}) {
  const idle = await idleWait();
  if (!idle) rec(`idle-before:${needle.slice(0, 18)}`, false, "app never went idle (human busy?) — send risked the busy guard");
  if (!(await waitReady())) rec(`ready:${needle.slice(0, 18)}`, false, "composer not ready");
  let chipOk = true;
  if (attach) {
    chipOk = await attachFile(attach, chip);
    rec(`chip:${chip}`, chipOk, chipOk ? "attachment chip appeared" : "chip NEVER appeared (file dropped?)");
  }
  const pre = await preState();
  const typed = await typeText(prompt);
  let res = await waitTurn(pre, 90000);
  if (res.status === "error") {
    await sleep(900);
    const pre2 = await preState();
    await typeText(prompt);
    res = await waitTurn(pre2, 90000);
  }
  await sleep(400);
  const m = await findMsg(needle);
  return { ...res, m, chipOk, sendable: typed.sendable };
}

const compactOk = (m, markers) => {
  const leaked = markers.filter((x) => (m.text || "").includes(x));
  return { ok: Boolean(m.found) && m.len < 400 && leaked.length === 0, leaked, len: m.len };
};

// ── setup ────────────────────────────────────────────────────────────────
const saved = await ev(`window.latex.settings.save({ provider: 'puter', selectedModel: 'puter/gpt-4o-mini', autoSelectModel: false }).then(s => s.provider + '/' + s.selectedModel)`);
console.log("model ->", JSON.stringify(saved));
await ev(`(() => { const b=[...document.querySelectorAll('.modeToggleBtn')].find(x=>x.textContent.includes('Chat')); if (b && !b.classList.contains('active')) b.click(); return true; })()`);
await sleep(700);

const TXT = `${DIR}\\test.txt`, PY = `${DIR}\\test.py`, BIG = `${DIR}\\large-test.txt`;
const FILE_MARKERS = ["LINE_MARKER_ALPHA", "LINE_MARKER_BRAVO", "Project notes for the Latex"];
const PY_MARKERS = ["def cart_total", "DISCOUNT_RATE", "cart_total(items)"];
const BIG_MARKERS = ["LARGE_MARKER_X", "large file line padding"];

const QA = "What is the MAGIC_NUMBER in the attached file? Reply with only the number.";
const QB = "What MAGIC number did I attach to this conversation earlier? Reply with only the digits.";
const QC = "Find the bug in the attached file. Answer in one short sentence.";
const QD = "What MAGIC number is in the attached file? Reply with only the digits.";
const QE = "Summarize the attached file in exactly three words.";

// ── A: text file — compact card + model READS content ────────────────────
await newChat();
{
  const t = await sendPhase("MAGIC_NUMBER in the attached", QA, { attach: TXT, chip: "test.txt" });
  const c = compactOk(t.m, FILE_MARKERS);
  rec("A1 card rendered", t.m.found && t.m.card === "test.txt", `found=${t.m.found} card=${t.m.card} meta=${JSON.stringify(t.m.meta)} turn=${t.status}`);
  rec("A2 visible message compact", c.ok, `len=${c.len} leaked=${c.leaked.join(",") || "none"}`);
  rec("A3 model READ file (4242)", /4242/.test(t.m.asst || ""), t.status === "error" ? `error: ${(t.err || "").slice(0, 90)}` : `reply: "${(t.m.asst || "").slice(0, 70)}"`);
  rec("A4 exact 1 message (no interference)", t.m.nUser === 1, `nUser=${t.m.nUser}`);
}

// ── B: follow-up, NO fresh attachment → meta replay ─────────────────────
{
  const t = await sendPhase("did I attach to this conversation earlier", QB);
  rec("B1 replay follow-up reads file (4242)", t.m.found && /4242/.test(t.m.asst || ""), t.status === "error" ? `error: ${(t.err || "").slice(0, 90)}` : `reply: "${(t.m.asst || "").slice(0, 70)}"`);
  rec("B2 exact 2 messages", t.m.found && t.m.nUser === 2, `nUser=${t.m ? t.m.nUser : "?"}`);
}

// ── C: code file stays compact ───────────────────────────────────────────
await newChat();
{
  const t = await sendPhase("Find the bug in the attached file", QC, { attach: PY, chip: "test.py" });
  const c = compactOk(t.m, PY_MARKERS);
  rec("C1 card + compact (no source in UI)", t.m.found && t.m.card === "test.py" && c.ok, `card=${t.m.card} len=${c.len} leaked=${c.leaked.join(",") || "none"} turn=${t.status}`);
  rec("C2 model inspected the code", t.m.found && (t.m.asst || "").length > 20, `reply: "${(t.m.asst || "").slice(0, 80)}"`);
}

// ── D: reload — card survives FROM DISK, then replay still works ────────
{
  await sleep(600);
  await send("Page.reload", {});
  await sleep(1800);
  const ready = await waitReady(30000);
  await ev(`(() => { const b=[...document.querySelectorAll('.modeToggleBtn')].find(x=>x.textContent.includes('Chat')); if (b && !b.classList.contains('active')) b.click(); return true; })()`);
  await sleep(700);
  let m = await findMsg("Find the bug in the attached file");
  if (!m.found) {
    // re-select MY conversation from Recents by title
    await ev(`(() => { const it=[...document.querySelectorAll('.conversationItem')].find(e=>(e.textContent||'').includes('Find the bug')); if (it) it.click(); return Boolean(it); })()`);
    await sleep(1200);
    m = await findMsg("Find the bug in the attached file");
  }
  const c = compactOk(m, PY_MARKERS);
  rec("D1 reload restores MY conversation", ready && m.found, `ready=${ready} found=${m.found} nUser=${m.nUser}`);
  rec("D2 reload: card from DISK, still compact", m.found && m.card === "test.py" && c.ok, `card=${m.card} len=${m.len} leaked=${c.leaked.join(",") || "none"}`);

  const t = await sendPhase("MAGIC number is in the attached", QD);
  rec("D3 replay AFTER reload reads file (4242)", t.m.found && /4242/.test(t.m.asst || ""), t.status === "error" ? `error: ${(t.err || "").slice(0, 90)}` : `reply: "${(t.m.asst || "").slice(0, 70)}"`);
}

// ── E: ~480KB file — accepted (4MB gate), compact + partial badge ───────
await newChat();
{
  const t = await sendPhase("Summarize the attached file in exactly", QE, { attach: BIG, chip: "large-test.txt" });
  const c = compactOk(t.m, BIG_MARKERS);
  const hasSize = /KB|MB|B/.test(t.m.meta || "");
  const partial = /partial/.test(t.m.meta || "");
  rec("E1 large file accepted + card + size", t.chipOk && t.m.found && t.m.card === "large-test.txt" && hasSize, `chip=${t.chipOk} card=${t.m.card} meta=${JSON.stringify(t.m.meta)}`);
  rec("E2 truncated badge (content capped 200KB)", partial, `meta=${JSON.stringify(t.m.meta)}`);
  rec("E3 large file message compact", c.ok, `len=${c.len} leaked=${c.leaked.join(",") || "none"} turn=${t.status}`);
  const answered = (t.m.asst || "").length > 3;
  const cleanErr = t.status === "error" && !/\[object Object\]/.test(t.err || "");
  rec("E4 model answered or readable error", answered || cleanErr, t.status === "error" ? `error: ${(t.err || "").slice(0, 100)}` : `reply: "${(t.m.asst || "").slice(0, 60)}"`);
}

// ── F: cross-cutting ─────────────────────────────────────────────────────
rec("F1 no renderer exceptions", exceptions.length === 0, exceptions.length ? exceptions[0].slice(0, 140) : "0 exceptions");

const fails = results.filter((x) => !x.pass);
console.log(`\n==== ${results.length - fails.length}/${results.length} PASS ====`);
process.exit(fails.length ? 1 : 0);
