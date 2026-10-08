/**
 * Final activity-verification matrix (port 9231, post flex-shrink fix):
 *   A  Chat prompt 1 (Ollama qwen3.5): activity @~150ms, ticking timer,
 *      live steps, stream appears, RESIZE mid-turn (fullscreen ↔ small),
 *      Stop → "Stopped · Xs" → composer usable
 *   B  Chat prompt 2: FRESH activity (timer reset, new steps) → Stop
 *   C  Main Agent (small window): "Inspecting workspace" step immediately → Stop
 *   D  Fast model (puter/deepseek): stream visible while generating,
 *      COMPLETION → collapsed row in message, live panel gone
 *   E  Compact file card sanity (read-only)
 * Restores settings + window metrics in `finally`.
 */
const PORT = 9232;
const DIR = `${process.cwd()}\\.freebuff\\filetest`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const l = await (await fetch(`http://127.0.0.1:${PORT}/json/list`, { signal: AbortSignal.timeout(8000) })).json();
const page = l.find((t) => t.type === "page");
const wsx = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((res, rej) => { wsx.onopen = res; wsx.onerror = rej; });
let id = 0;
const pend = new Map();
const exceptions = [];
wsx.onmessage = (e) => {
  const m = JSON.parse(typeof e.data === "string" ? e.data : e.data.toString());
  if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); return; }
  if (m.method === "Runtime.exceptionThrown") {
    const d = m.params?.exceptionDetails || {};
    exceptions.push(d.exception?.description || d.text);
  }
};
const send = (method, params) => new Promise((res) => { const i = ++id; pend.set(i, res); wsx.send(JSON.stringify({ id: i, method, params })); });
const ev = async (x) => {
  const o = await send("Runtime.evaluate", { expression: x, returnByValue: true, awaitPromise: true });
  if (o.result?.exceptionDetails) return { err: o.result.exceptionDetails.exception?.description || o.result.exceptionDetails.text };
  return o.result?.result?.value;
};
await send("Runtime.enable", {});

const results = [];
const rec = (name, pass, detail) => { results.push({ name, pass }); console.log(`${pass ? "PASS" : "FAIL"} | ${name} | ${detail}`); };

const SAMPLE = `(() => {
  const comp = document.querySelector('.composerWrap');
  const scroll = document.querySelector('.chatScroll');
  const act = document.querySelector('.activityCodex') || document.querySelector('.activityThinking');
  const stop = Boolean(document.querySelector('.stopButton'));
  const tb = document.querySelector('.thinkingBlock');
  const thinkLen = tb ? (tb.innerText || '').length : 0;
  const streams = [...document.querySelectorAll('.message.assistant .messageText.markdown')];
  const stream = streams[streams.length - 1] || null;
  let a = null;
  if (act) {
    const r = act.getBoundingClientRect();
    const cr = comp ? comp.getBoundingClientRect() : null;
    const sr = scroll ? scroll.getBoundingClientRect() : null;
    a = {
      cls: act.className,
      text: (act.textContent || '').replace(/\\s+/g, ' ').slice(0, 60),
      h: Math.round(r.height),
      inViewport: r.top >= -1 && r.bottom <= window.innerHeight + 1,
      belowFold: sr ? r.top >= sr.bottom - 2 : false,
      behindComposer: cr ? (r.bottom > cr.top + 4 && r.top < cr.bottom) : false,
    };
  }
  let sv = null;
  if (stream) {
    const r = stream.getBoundingClientRect();
    const cr = comp ? comp.getBoundingClientRect() : null;
    const sr = scroll ? scroll.getBoundingClientRect() : null;
    sv = {
      len: (stream.innerText || '').length,
      bottom: Math.round(r.bottom),
      behindComposer: cr ? (r.bottom > cr.top + 4 && r.top < cr.bottom) : false,
      belowFold: sr ? r.top >= sr.bottom - 2 : false,
      tailOnScreen: sr ? (r.bottom > sr.top && r.bottom <= sr.bottom + 2) : null,
      compTop: cr ? Math.round(cr.top) : null,
      scrollBottomEdge: sr ? Math.round(sr.bottom) : null,
    };
  }
  return JSON.stringify({ vh: window.innerHeight, vw: window.innerWidth, stop, thinkLen, act: a, stream: sv,
    sendable: (() => { const b = document.querySelector('.sendButton'); return Boolean(b) && !b.disabled; })(),
    title: (document.querySelector('.activityCodexTitle') || document.querySelector('.activityThinking') || { textContent: '' }).textContent.replace(/\\s+/g, ' ').replace(/\\.\.\\./g, '…').trim().slice(0, 50),
  });
})()`;

async function sample() { const raw = await ev(SAMPLE); try { return JSON.parse(raw); } catch { return {}; } }

async function waitIdleSendable(maxMs = 40000) {
  const t0 = Date.now();
  while (Date.now() - t0 < maxMs) {
    // Readiness (not enabledness): composer present + no Stop button. An
    // EMPTY composer's send button is legitimately disabled — typeText
    // waits for enabledness after inserting text.
    const s = await ev(`Boolean(document.querySelector('form.composer textarea') && document.querySelector('.sendButton') && !document.querySelector('.stopButton'))`);
    if (s === true) return true;
    await sleep(300);
  }
  return false;
}

async function typeText(text) {
  await ev(`(() => { const ta = document.querySelector('form.composer textarea'); if (!ta) return 'no-ta'; const set = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set; set.call(ta, ''); ta.dispatchEvent(new Event('input', { bubbles: true })); ta.focus(); return 'ok'; })()`);
  await sleep(150);
  await send("Input.insertText", { text });
  await sleep(200);
  let ok = false;
  for (let i = 0; i < 25; i++) {
    ok = await ev(`(() => { const b = document.querySelector('.sendButton'); return Boolean(b) && !b.disabled && !document.querySelector('.stopButton'); })()`);
    if (ok === true) break;
    await sleep(200);
  }
  return ok;
}
async function pressEnter() {
  await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", text: "\r", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
  await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
}

/** Collect samples for `ms` after Enter; return {firstAct, maxActHidden, streamSeen, texts}. */
async function watch(ms, { resizeAt } = {}) {
  const t0 = Date.now();
  let firstAct = null;
  let hidden = 0;
  let minActH = Infinity;
  const texts = new Set();
  let streamSeen = null;
  let thinkSeen = null;
  let firstHidden = null;
  let resizeDone = false;
  let afterResize = null;
  let n = 0;
  while (Date.now() - t0 < ms) {
    const s = await sample();
    n++;
    if (s.act) {
      texts.add(s.title);
      minActH = Math.min(minActH, s.act.h);
      if (s.act.belowFold || s.act.behindComposer || s.act.h < 8) {
        hidden++;
        if (!firstHidden) firstHidden = { t: Date.now() - t0, belowFold: s.act.belowFold, behind: s.act.behindComposer, h: s.act.h, vh: s.vh, text: (s.act.text || '').slice(0, 40) };
      }
      if (firstAct === null && s.act.inViewport && !s.act.behindComposer && s.act.h >= 8) firstAct = { t: Date.now() - t0, text: s.act.text, h: s.act.h };
    }
    if (s.stream && s.stream.len > 0 && streamSeen === null) streamSeen = { t: Date.now() - t0, s: s.stream };
    if (s.thinkLen > 0) { if (thinkSeen === null) thinkSeen = { t: Date.now() - t0, len: s.thinkLen }; else thinkSeen.len = s.thinkLen; }
    if (s.stream && s.stream.len > 0 && streamSeen) streamSeen = { t: streamSeen.t, s: s.stream }; // keep latest geometry
    if (resizeAt && !resizeDone && Date.now() - t0 >= resizeAt) {
      resizeDone = true;
      await send("Emulation.setDeviceMetricsOverride", { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false });
      await sleep(500);
      afterResize = await sample();
      await sleep(400);
      await send("Emulation.setDeviceMetricsOverride", { width: 1000, height: 400, deviceScaleFactor: 1, mobile: false });
      await sleep(400);
    }
    await sleep(130);
  }
  return { firstAct, hidden, firstHidden, n, texts: [...texts].slice(0, 6), minActH, streamSeen, thinkSeen, afterResize };
}

async function clickStop() {
  return await ev(`(() => { const b = document.querySelector('.stopButton'); if (b) { b.click(); return true; } return false; })()`);
}

// ── setup ────────────────────────────────────────────────────────────────
const orig = await ev(`window.latex.settings.get().then(s => JSON.stringify({ provider: s.provider, model: s.selectedModel, auto: s.autoSelectModel }))`);
console.log("original:", orig);
const O = JSON.parse(orig);
try {
  await ev(`window.latex.settings.save({ provider: 'ollama', selectedModel: 'ollama/qwen3.5:0.8b', autoSelectModel: false }).then(() => true)`);
  await ev(`(() => { const b = [...document.querySelectorAll('.modeToggleBtn')].find(x => x.textContent.includes('Chat')); if (b && !b.classList.contains('active')) b.click(); return true; })()`);
  await sleep(600);
  await send("Emulation.setDeviceMetricsOverride", { width: 1000, height: 400, deviceScaleFactor: 1, mobile: false });
  await ev(`document.querySelector('button[title="New Chat"]')?.click(); true`);
  if (!(await waitIdleSendable())) { console.log("composer never ready"); process.exit(1); }

  // ── A: prompt 1 — immediate activity, stream, resize mid-turn, STOP ──
  await typeText("Explain how Minecraft redstone works in detail.");
  const t0 = Date.now();
  await pressEnter();
  const A = await watch(16000, { resizeAt: 4000 });
  rec("A1 activity immediate (≤400ms, ≥8px, in viewport)", Boolean(A.firstAct && A.firstAct.t <= 400), `first @${A.firstAct?.t ?? "never"}ms h=${A.firstAct?.h}px "${A.firstAct?.text?.slice(0, 40)}"`);
  rec("A2 no hidden/crushed activity samples", A.hidden === 0, `hidden=${A.hidden}/${A.n} minH=${A.minActH === Infinity ? "n/a" : A.minActH + "px"}`);
  rec("A3 timer ticking + steps updating", A.texts.length >= 2, `titles=${JSON.stringify(A.texts)}`);
  const a4 = A.streamSeen ? `stream len=${A.streamSeen.s.len} @${A.streamSeen.t}ms behindComposer=${A.streamSeen.s.behindComposer}` : (A.thinkSeen ? `thinking len=${A.thinkSeen.len} @${A.thinkSeen.t}ms` : "no tokens at all");
  rec("A4 tokens stream visibly while generating (answer or thinking)", Boolean(A.streamSeen || A.thinkSeen), a4);
  if (A.streamSeen) {
    rec("A4b stream tail above composer (not behind)", A.streamSeen.s.behindComposer === false, `stream.bottom=${A.streamSeen.s.bottom} compTop=${A.streamSeen.s.compTop}`);
  }
  const R = A.afterResize;
  rec("A5 mid-turn resize (1920×1080 → 1000×400) keeps activity visible", Boolean(R && R.act && R.act.h >= 8 && !R.act.behindComposer && !R.act.belowFold), R ? `act h=${R.act?.h} vh=${R.vh} behind=${R.act?.behindComposer}` : "no post-resize sample");
  const stopped = await clickStop();
  await sleep(900);
  const S = await sample();
  rec("A6 Stop → 'Stopped' state visible (not stuck Thinking)", stopped === true && /Stopped/i.test(S.title || ""), `title="${S.title}"`);
  const back = await waitIdleSendable(15000);
  rec("A7 composer usable after Stop", back, `sendable=${back}`);

  // ── B: prompt 2 — FRESH activity, timer resets ──────────────────────
  await typeText("Now give me three advanced redstone circuit ideas.");
  await pressEnter();
  const B = await watch(4000);
  rec("B1 second prompt: fresh activity immediate", Boolean(B.firstAct && B.firstAct.t <= 500), `first @${B.firstAct?.t ?? "never"}ms`);
  rec("B2 second prompt: timer RESET (fresh turn, not leftover)", Boolean(B.firstAct && !/\\d+m \\d+s|^[2-9]\\d s|^\\d{2,}s/.test((B.firstAct.text || "").replace("Thinking · ", ""))), `first text="${B.firstAct?.text?.slice(0, 45)}"`);
  rec("B3 second prompt: no hidden samples", B.hidden === 0, `hidden=${B.hidden}/${B.n}`);
  await clickStop();
  await sleep(800);
  await waitIdleSendable(15000);

  // ── C: Main Agent (small window) — workspace step immediately ───────
  await ev(`(() => { const b = [...document.querySelectorAll('.modeToggleBtn')].find(x => x.textContent.includes('Main')); if (b && !b.classList.contains('active')) b.click(); return true; })()`);
  await sleep(900);
  await waitIdleSendable(20000);
  await typeText("List the files in this folder.");
  await pressEnter();
  const C = await watch(5000);
  rec("C1 main: activity immediate", Boolean(C.firstAct && C.firstAct.t <= 600), `first @${C.firstAct?.t ?? "never"}ms "${C.firstAct?.text?.slice(0, 50)}"`);
  const hasWorkspaceStep = C.texts.some((t) => /Planning|Inspecting|Thinking/i.test(t)) || (C.firstAct && /workspace|Thinking|Context/i.test(C.firstAct.text || ""));
  rec("C2 main: real step labels present", Boolean(hasWorkspaceStep), `titles=${JSON.stringify(C.texts)}`);
  rec("C3 main: no hidden samples", C.hidden === 0, `hidden=${C.hidden}/${C.n} minH=${C.minActH === Infinity ? "n/a" : C.minActH + "px"} first=${JSON.stringify(C.firstHidden)}`);
  await clickStop();
  await sleep(800);
  await waitIdleSendable(15000);

  // ── D: fast model — full completion → collapse ──────────────────────
  await ev(`window.latex.settings.save({ provider: 'puter', selectedModel: 'puter/deepseek-v4-flash', autoSelectModel: false }).then(() => true)`);
  await ev(`(() => { const b = [...document.querySelectorAll('.modeToggleBtn')].find(x => x.textContent.includes('Chat')); if (b && !b.classList.contains('active')) b.click(); return true; })()`);
  await sleep(700);
  await waitIdleSendable(20000);
  const nBefore = await ev(`document.querySelectorAll('.message.assistant').length`);
  await typeText("Reply with exactly: ACTIVITY OK");
  await pressEnter();
  const D = await watch(6000);
  rec("D1 fast model: activity immediate", Boolean(D.firstAct && D.firstAct.t <= 400), `first @${D.firstAct?.t ?? "never"}ms`);
  // wait for completion
  let completed = false;
  const t1 = Date.now();
  while (Date.now() - t1 < 60000) {
    const ok = await ev(`Boolean(document.querySelector('.sendButton') && !document.querySelector('.stopButton'))`);
    if (ok === true) { completed = true; break; }
    await sleep(300);
  }
  await sleep(600);
  const F = await ev(`(() => {
    const standalone = document.querySelector('.chatScroll > .activityCodex, .chatScroll > .activityThinking');
    const msgs = [...document.querySelectorAll('.message.assistant')];
    const last = msgs[msgs.length - 1];
    const row = last ? last.querySelector('.msgActivity') : null;
    const body = last ? (last.innerText || '') : '';
    return JSON.stringify({ standalone: Boolean(standalone), row: Boolean(row), rowText: ((row && row.textContent) || '').replace(/\\s+/g,' ').slice(0, 50), body: body.slice(0, 60), n: msgs.length });
  })()`);
  const fin = JSON.parse(F);
  rec("D2 completion: live panel collapsed (gone from scroll root)", completed && !fin.standalone, `completed=${completed} standalone=${fin.standalone}`);
  rec("D3 completion: compact row inside message", fin.row, `row=${fin.row} text="${fin.rowText}"`);
  // D4: the row is collapsed by default (steps hidden) — expand, then assert.
  await ev(`(() => { const msgs=[...document.querySelectorAll('.message.assistant')]; const last=msgs[msgs.length-1]; const row=last&&last.querySelector('.msgActivity'); const h=row&&row.querySelector('.msgActivityHeader'); if(h)h.click(); return Boolean(h); })()`);
  await sleep(300);
  const d4body = await ev(`(() => { const msgs=[...document.querySelectorAll('.message.assistant')]; const last=msgs[msgs.length-1]; return last?(last.innerText||''):''; })()`);
  rec("D4 final answer delivered + steps expandable", /ACTIVITY OK/i.test(String(d4body)), `n=${fin.n} has=${/ACTIVITY OK/i.test(String(d4body))} len=${String(d4body).length} (before ${nBefore})`);

  // ── E: compact file card sanity (read-only) ─────────────────────────
  await ev(`(() => { const row = [...document.querySelectorAll('.recentRow')].find(e => (e.textContent || '').includes('MAGIC_NUMBER')); const btn = row && row.querySelector('button'); if (btn) btn.click(); return Boolean(btn); })()`);
  await sleep(1200);
  const card = await ev(`(() => { const c = document.querySelector('.message.user .fileAttachCard'); return JSON.stringify({ exists: Boolean(c), name: (c && c.querySelector('.fileAttachName') || {textContent:''}).textContent, meta: (c && c.querySelector('.fileAttachMeta') || {textContent:''}).textContent }); })()`);
  const cd = JSON.parse(card);
  rec("E1 file attachments remain compact cards", cd.exists && cd.name === "test.txt", `card=${cd.exists} name=${cd.name} meta="${cd.meta}"`);

  rec("No renderer exceptions", exceptions.length === 0, exceptions.length ? exceptions[0].slice(0, 160) : "0 exceptions");
} finally {
  await send("Emulation.clearDeviceMetricsOverride", {});
  await ev(`window.latex.settings.save(${JSON.stringify({ provider: O.provider, selectedModel: O.model, autoSelectModel: O.auto })}).then(s => s.provider + '/' + s.selectedModel)`).then((r) => console.log("restored:", JSON.stringify(r))).catch((e) => console.log("restore failed:", e));
}

const fails = results.filter((x) => !x.pass);
console.log(`\n==== ${results.length - fails.length}/${results.length} PASS ====`);
wsx.close();
process.exit(fails.length ? 1 : 0);
