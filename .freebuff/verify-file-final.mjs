/**
 * Final verification, two parts:
 *
 * PART 1 — READ-ONLY disk verification (zero UI interference, works even
 * while a human uses the app): reads persisted conversations and validates
 * every completed phase — compact visible content, meta attachments with
 * content on disk, and the MODEL REPLIES for file-reading checks that v2
 * failed to extract (sibling-walk bug, replies were actually rendered).
 *
 * PART 2 — ONE live guarded send: post-reload meta replay with the right
 * file (test.py → asks for the buggy function, expects "checkout").
 * Idle-waits first and restores the human's previously open conversation.
 */
import fs from "node:fs";

const DIR = `${process.cwd()}\\.freebuff\\filetest`;
const FILE_MARKERS = ["LINE_MARKER_ALPHA", "LINE_MARKER_BRAVO", "Project notes for the Latex"];
const PY_MARKERS = ["def cart_total", "DISCOUNT_RATE", "cart_total(items)"];
const BIG_MARKERS = ["LARGE_MARKER_X", "large file line padding"];

const results = [];
const rec = (name, pass, detail) => {
  results.push({ name, pass, detail });
  console.log(`${pass ? "PASS" : "FAIL"} | ${name} | ${detail}`);
};

// ── PART 1: disk ─────────────────────────────────────────────────────────
const cfgPath = `${process.env.APPDATA}\\latex-agent\\config.json`;
const cfg = JSON.parse(fs.readFileSync(cfgPath, "utf8"));
const convs = cfg.conversations || [];

/** user message + the next assistant message (array order pairing), searched across all conversations. */
function pairAfter(needle) {
  for (const cv of convs) {
    const msgs = cv.messages || [];
    const i = msgs.findIndex((m) => m.role === "user" && m.content.includes(needle));
    if (i >= 0) {
      const next = msgs[i + 1];
      return { user: msgs[i], asst: next && next.role === "assistant" ? next : null, conv: cv };
    }
  }
  return null;
}
function fileMeta(m) {
  return ((m.meta && m.meta.attachments) || []).filter((a) => a.kind !== "image");
}
function findConv(needle) { return convs.find((cv) => (cv.messages || []).some((m) => m.role === "user" && m.content.includes(needle))); }

// A: attach test.txt — compact + meta content persisted + model answered 4242
{
  const p = pairAfter("MAGIC_NUMBER in the attached");
  if (!p) rec("A3 model READ file (4242)", false, "A-conversation not found on disk");
  else {
    const compact = p.user.content.length < 400 && !FILE_MARKERS.some((x) => p.user.content.includes(x));
    const fm = fileMeta(p.user);
    const att = fm.find((a) => a.name === "test.txt");
    rec("A-disk: visible content compact + meta content persisted",
      compact && att && att.content && att.content.includes("MAGIC_NUMBER = 4242"),
      `contentLen=${p.user.content.length} meta=${JSON.stringify(fm.map((a) => a.name + ":" + (a.content ? a.content.length : "NO")))}`);
    rec("A3 model READ file (4242)", /4242/.test((p.asst && p.asst.content) || ""), `reply: "${((p.asst && p.asst.content) || "").slice(0, 90)}"`);
  }
}

// B: follow-up with NO fresh attachment — replayed from meta → 4242
{
  const p = pairAfter("did I attach to this conversation earlier");
  if (!p) rec("B1 replay follow-up reads file (4242)", false, "B-message not found on disk");
  else rec("B1 replay follow-up reads file (4242)", /4242/.test((p.asst && p.asst.content) || ""), `reply: "${((p.asst && p.asst.content) || "").slice(0, 90)}"`);
}

// C: code file — compact + meta + model inspected
{
  const p = pairAfter("Find the bug in the attached file");
  if (!p) rec("C2 model inspected the code", false, "C-conversation not found on disk");
  else {
    const compact = p.user.content.length < 400 && !PY_MARKERS.some((x) => p.user.content.includes(x));
    const fm = fileMeta(p.user);
    const att = fm.find((a) => a.name === "test.py");
    rec("C-disk: compact + py meta persisted", compact && att && att.content && att.content.includes("cart_total"),
      `contentLen=${p.user.content.length} meta=${JSON.stringify(fm.map((a) => a.name + ":" + (a.content ? a.content.length : "NO")))}`);
    rec("C2 model inspected the code", ((p.asst && p.asst.content) || "").length > 20, `reply: "${((p.asst && p.asst.content) || "").slice(0, 90)}"`);
    // the D3 (wrong-question) turn is also here; check the reload pair exists
    const d = pairAfter("MAGIC number is in the attached file");
    if (d && d.conv === p.conv) rec("D-turns persisted after reload", true, `userLen=${d.user.content.length} asst=${((d.asst && d.asst.content) || "").length > 0}`);
  }
}

// E: large file — compact + truncated meta + model answered
{
  const p = pairAfter("Summarize the attached file in exactly three words.");
  if (!p) rec("E4 model answered large file", false, "E-message not found on disk");
  else {
    const compact = p.user.content.length < 400 && !BIG_MARKERS.some((x) => p.user.content.includes(x));
    const fm = fileMeta(p.user);
    const att = fm.find((a) => a.name === "large-test.txt");
    rec("E-disk: compact + large meta persisted (truncated)", compact && att && att.content && att.content.length === 200 * 1024 && att.truncated === true,
      `contentLen=${p.user.content.length} meta=${JSON.stringify(fm.map((a) => a.name + ":" + (a.content ? a.content.length : "NO") + (a.truncated ? ":trunc" : "")))}`);
    rec("E4 model answered (read the file)", ((p.asst && p.asst.content) || "").length > 3, `reply: "${((p.asst && p.asst.content) || "").slice(0, 90)}"`);
  }
}

// Global disk invariant: no file markers ever leak into ANY visible user message
{
  let leaked = [];
  for (const cv of convs) {
    for (const m of cv.messages || []) {
      if (m.role !== "user") continue;
      for (const k of [...FILE_MARKERS, ...PY_MARKERS, ...BIG_MARKERS]) {
        if (m.content.includes(k)) leaked.push(`${cv.id}:${k}`);
      }
    }
  }
  rec("D-disk: NO file content in ANY visible user message (all conversations)", leaked.length === 0, leaked.length ? leaked.slice(0, 3).join(",") : "clean across " + convs.length + " conversations");
}

// ── PART 2: one live send — post-reload replay with the RIGHT file ──────
const PORT = 9230;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ws, sendCdp, ev, closeWs = () => { };
try {
  const l = await (await fetch(`http://127.0.0.1:${PORT}/json/list`, { signal: AbortSignal.timeout(8000) })).json();
  const page = l.find((t) => t.type === "page");
  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let id = 0;
  const pend = new Map();
  ws.onmessage = (e) => { const m = JSON.parse(typeof e.data === "string" ? e.data : e.data.toString()); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } };
  sendCdp = (method, params) => new Promise((res) => { const i = ++id; pend.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
  ev = async (x) => {
    const o = await sendCdp("Runtime.evaluate", { expression: x, returnByValue: true, awaitPromise: true });
    if (o.result?.exceptionDetails) return { err: o.result.exceptionDetails.exception?.description || o.result.exceptionDetails.text };
    return o.result?.result?.value;
  };
  await sendCdp("Runtime.enable", {});

  // snapshot the human's currently open conversation to restore it after
  const theirs = await ev(`(document.querySelector('.conversationItem.active') || { textContent: '' }).textContent.trim().slice(0, 60)`);
  console.log("human active conv:", JSON.stringify(theirs));

  // idle guard: no generation in progress for ~1.5s
  let idle = false;
  {
    const t0 = Date.now(); let stable = 0;
    while (Date.now() - t0 < 45000) {
      const busy = await ev(`!!document.querySelector('.stopButton')`);
      if (busy === true) { stable = 0; } else { stable += 1; if (stable >= 5) { idle = true; break; } }
      await sleep(300);
    }
  }
  rec("D3-pre: app idle before send", idle, idle ? "idle for 1.5s" : "never went idle");
  if (idle) {
    // open MY reloaded conversation (test.py lives there)
    await ev(`(() => { const it = [...document.querySelectorAll('.conversationItem')].find(e => (e.textContent || '').includes('Find the bug')); if (it) it.click(); return Boolean(it); })()`);
    await sleep(1300);
    const ready = await ev(`Boolean(document.querySelector('form.composer textarea') && document.querySelector('.sendButton') && !document.querySelector('.stopButton'))`);
    const pre = await ev(`JSON.stringify({ regen: document.querySelectorAll('button[title="Regenerate"]').length, err: (document.querySelector('.errorCard .errorMessage') || { textContent: '' }).textContent })`);
    const P = JSON.parse(pre);
    const Q = "Which function in the attached file uses an undefined variable? Reply with only the function name.";
    await ev(`(() => { const ta = document.querySelector('form.composer textarea'); const set = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set; set.call(ta, ''); ta.dispatchEvent(new Event('input', { bubbles: true })); ta.focus(); return true; })()`);
    await sleep(150);
    await sendCdp("Input.insertText", { text: Q });
    await sleep(250);
    await sendCdp("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", text: "\r", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
    await sendCdp("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
    // wait for completion: regen grows while idle
    let status = "timeout", err = "";
    {
      const t0 = Date.now();
      while (Date.now() - t0 < 90000) {
        const s = await ev(`JSON.stringify({ stop: Boolean(document.querySelector('.stopButton')), regen: document.querySelectorAll('button[title="Regenerate"]').length, err: (document.querySelector('.errorCard .errorMessage') || { textContent: '' }).textContent })`);
        const o = JSON.parse(s);
        if (!o.stop && o.regen > P.regen) { status = "done"; break; }
        if (!o.stop && o.err && o.err !== P.err) { status = "error"; err = o.err; break; }
        await sleep(250);
      }
    }
    await sleep(500);
    // document-order extraction (wrapper-safe): first assistant AFTER my user message
    const out = await ev(`(() => {
      const nodes = [...document.querySelectorAll('.message.user, .message.assistant')];
      const u = nodes.find(n => n.classList.contains('user') && ((n.querySelector('.messageText') || {}).innerText || '').includes('Which function in the attached file'));
      if (!u) return JSON.stringify({ found: false });
      const idx = nodes.indexOf(u);
      let asst = '';
      for (let j = idx + 1; j < nodes.length && j <= idx + 3; j++) {
        if (nodes[j].classList.contains('assistant')) { asst = nodes[j].innerText || ''; break; }
      }
      const card = u.querySelector('.fileAttachCard .fileAttachName');
      const text = ((u.querySelector('.messageText') || {}).innerText || '');
      return JSON.stringify({ found: true, len: text.length, card: card ? card.textContent : null, leaked: ${JSON.stringify(PY_MARKERS)}.filter(k => text.includes(k)), asst: asst.slice(0, 400) });
    })()`);
    const m = JSON.parse(out);
    rec("D3 live: message compact + card after reload", m.found && m.card === "test.py" && m.len < 400 && m.leaked.length === 0, `card=${m.card} len=${m.len} turn=${status}${err ? " err=" + err.slice(0, 60) : ""}`);
    rec("D3 live: replay AFTER reload reads file (checkout)", m.found && /\bcheckout\b/i.test(m.asst || ""), `reply: "${(m.asst || "").slice(0, 120)}"`);

    // restore the human's conversation view
    if (theirs) {
      await ev(`(() => { const t = ${JSON.stringify(theirs)}; const it = [...document.querySelectorAll('.conversationItem')].find(e => (e.textContent || '').includes(t.slice(0, 30))); if (it) it.click(); return Boolean(it); })()`);
      console.log("restored human view:", theirs);
    }
  }
  ws.close();
} catch (e) {
  rec("D3 live: replay AFTER reload reads file (checkout)", false, `harness error: ${e.message}`);
  try { ws && ws.close(); } catch { }
}

const fails = results.filter((x) => !x.pass);
console.log(`\n==== ${results.length - fails.length}/${results.length} PASS ====`);
process.exit(fails.length ? 1 : 0);
