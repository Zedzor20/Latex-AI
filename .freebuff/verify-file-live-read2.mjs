/**
 * Final live verification (reader v2):
 *  - open conversations by clicking the INNER BUTTON of .recentRow (the row
 *    div itself has no click handler — v1 bug),
 *  - wrapper-safe document-order pair extraction,
 *  - READ-ONLY checks: A fresh-attach read (4242), B meta replay (4242),
 *    C code inspection, E large-file pair, D3-q existing reply,
 *  - ONE guarded live send in the C conversation: post-reload replay with
 *    test.py meta → model must name the buggy function ("checkout").
 *    Idle-gated so a human's active generation is never raced.
 */
const PORT = 9230;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const l = await (await fetch(`http://127.0.0.1:${PORT}/json/list`, { signal: AbortSignal.timeout(8000) })).json();
const page = l.find((t) => t.type === "page");
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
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
const send = (method, params) => new Promise((res) => { const i = ++id; pend.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async (x) => {
  const o = await send("Runtime.evaluate", { expression: x, returnByValue: true, awaitPromise: true });
  if (o.result?.exceptionDetails) return { err: o.result.exceptionDetails.exception?.description || o.result.exceptionDetails.text };
  return o.result?.result?.value;
};
await send("Runtime.enable", {});

const results = [];
const rec = (name, pass, detail) => { results.push({ name, pass }); console.log(`${pass ? "PASS" : "FAIL"} | ${name} | ${detail}`); };
const clean = (s) => (s || "").replace(/\s+/g, " ").trim();

async function openConv(needle) {
  const ok = await ev(`(() => {
    const row = [...document.querySelectorAll('.recentRow')].find(e => (e.textContent || '').includes(${JSON.stringify(needle)}));
    const btn = row && row.querySelector('button');
    if (btn) btn.click();
    return Boolean(btn);
  })()`);
  if (!ok) return false;
  for (let i = 0; i < 20; i++) {
    const found = await ev(`[...document.querySelectorAll('.message.user')].some(u => ((u.querySelector('.messageText') || {}).innerText || '').includes(${JSON.stringify(needle)}))`);
    if (found === true) return true;
    await sleep(300);
  }
  return false;
}

async function readPair(needle) {
  const s = await ev(`(() => {
    const nodes = [...document.querySelectorAll('.message.user, .message.assistant')];
    const u = nodes.find(n => n.classList.contains('user') && ((n.querySelector('.messageText') || {}).innerText || '').includes(${JSON.stringify(needle)}));
    if (!u) return JSON.stringify({ found: false });
    const idx = nodes.indexOf(u);
    let asst = '';
    for (let j = idx + 1; j < nodes.length && j <= idx + 3; j++) {
      if (nodes[j].classList.contains('assistant')) { asst = nodes[j].innerText || ''; break; }
    }
    const card = u.querySelector('.fileAttachCard .fileAttachName');
    const meta = u.querySelector('.fileAttachCard .fileAttachMeta');
    const text = ((u.querySelector('.messageText') || {}).innerText || '');
    return JSON.stringify({
      found: true, len: text.length, card: card ? card.textContent : null, meta: meta ? meta.textContent : null,
      asstBody: asst.split('Finished').pop().split('Stopped').pop().slice(0, 400)
    });
  })()`);
  try { return JSON.parse(s); } catch { return { found: false }; }
}

async function idleWait(maxMs = 45000) {
  const t0 = Date.now(); let stable = 0;
  while (Date.now() - t0 < maxMs) {
    const busy = await ev(`!!document.querySelector('.stopButton')`);
    if (busy === true) { stable = 0; } else { stable += 1; if (stable >= 5) return true; }
    await sleep(300);
  }
  return false;
}

// ensure Chat mode (Recents filter is mode-scoped)
await ev(`(() => { const b = [...document.querySelectorAll('.modeToggleBtn')].find(x => x.textContent.includes('Chat')); if (b && !b.classList.contains('active')) b.click(); return true; })()`);
await sleep(600);

// ── A + B (same conversation): fresh attach read + meta replay ───────────
{
  const opened = await openConv("MAGIC_NUMBER in the attached");
  rec("open A conversation", opened, opened ? "opened via recentRow button" : "row/button not found");
  if (opened) {
    await sleep(400);
    const a = await readPair("MAGIC_NUMBER in the attached");
    rec("A1+A2 card + compact (live)", a.found && a.card === "test.txt" && a.len < 400, `card=${a.card} meta=${JSON.stringify(a.meta)} len=${a.len}`);
    rec("A3 model READ file (4242)", /4242/.test(a.asstBody || ""), `reply: "${clean(a.asstBody).slice(0, 130)}"`);
    const b = await readPair("did I attach to this conversation earlier");
    rec("B1 replay follow-up reads file (4242)", b.found && /4242/.test(b.asstBody || ""), `reply: "${clean(b.asstBody).slice(0, 130)}"`);
  }
}

// ── C conversation: code file checks, then ONE guarded replay send ───────
{
  const opened = await openConv("Find the bug in the attached file");
  rec("open C conversation", opened, opened ? "opened via recentRow button" : "row/button not found");
  if (opened) {
    await sleep(400);
    const c = await readPair("Find the bug in the attached file");
    rec("C1 card + compact (live)", c.found && c.card === "test.py" && c.len < 400, `card=${c.card} meta=${JSON.stringify(c.meta)} len=${c.len}`);
    rec("C2 model inspected the code", clean(c.asstBody).length > 25, `reply: "${clean(c.asstBody).slice(0, 150)}"`);

    // ONE live send: replay of test.py meta after reload → must name "checkout"
    const idle = await idleWait();
    rec("D3-pre idle gate", idle, idle ? "app idle 1.5s — sending" : "human busy — send skipped");
    if (idle) {
      const Q = "Which function in the attached file uses an undefined variable? Reply with only the function name.";
      const pre = await ev(`JSON.stringify({ regen: document.querySelectorAll('button[title="Regenerate"]').length, err: (document.querySelector('.errorCard .errorMessage') || { textContent: '' }).textContent })`);
      const P = JSON.parse(pre);
      await ev(`(() => { const ta = document.querySelector('form.composer textarea'); if (!ta) return false; const set = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set; set.call(ta, ''); ta.dispatchEvent(new Event('input', { bubbles: true })); ta.focus(); return true; })()`);
      await sleep(150);
      await send("Input.insertText", { text: Q });
      await sleep(250);
      await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", text: "\r", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
      await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
      let status = "timeout", err = "";
      const t0 = Date.now();
      while (Date.now() - t0 < 90000) {
        const s = await ev(`JSON.stringify({ stop: Boolean(document.querySelector('.stopButton')), regen: document.querySelectorAll('button[title="Regenerate"]').length, err: (document.querySelector('.errorCard .errorMessage') || { textContent: '' }).textContent })`);
        const o = JSON.parse(s);
        if (!o.stop && o.regen > P.regen) { status = "done"; break; }
        if (!o.stop && o.err && o.err !== P.err) { status = "error"; err = o.err; break; }
        await sleep(250);
      }
      await sleep(500);
      const m = await readPair("Which function in the attached file uses an undefined");
      const compactNow = m.found && m.len < 400;
      rec("D3 live: replay message compact (no attachment re-dump)", compactNow, `len=${m.len} card=${m.card} turn=${status}${err ? " err=" + clean(err).slice(0, 70) : ""}`);
      rec("D3 live: replay AFTER reload reads file (checkout)", m.found && /\bcheckout\b/i.test(m.asstBody || ""), `reply: "${clean(m.asstBody).slice(0, 150)}"`);
    }
  }
}

// ── E: D3-q's earlier reply lives here (informational) + final state ─────
{
  const opened = await openConv("Summarize the attached file in exactly");
  if (opened) {
    await sleep(400);
    const e = await readPair("Summarize the attached file in exactly");
    rec("E re-check: card(size partial) + compact", e.found && e.card === "large-test.txt" && e.len < 400, `card=${e.card} meta=${JSON.stringify(e.meta)} len=${e.len}`);
    rec("E re-check: model read large file", clean(e.asstBody).length > 3, `reply: "${clean(e.asstBody).slice(0, 120)}"`);
  }
}

rec("No renderer exceptions", exceptions.length === 0, exceptions.length ? exceptions[0].slice(0, 140) : "0 exceptions");

const fails = results.filter((x) => !x.pass);
console.log(`\n==== ${results.length - fails.length}/${results.length} PASS ====`);
ws.close();
process.exit(fails.length ? 1 : 0);
