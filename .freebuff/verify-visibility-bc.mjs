/**
 * Suite v3 — the two remaining checks:
 *   1. Streaming ANSWER visible while generating (not just the activity row).
 *   2. Manual scroll-up stops the follow during a LIVE stream; scroll back resumes.
 * Waits for the send button to be ready before sending (phase B in run 3
 * fired Enter before the button existed, so the send never launched).
 */
const PORT = 9227;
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
  if (o.result?.exceptionDetails) return { err: o.result.exceptionDetails.exception?.description || o.result.exceptionDetails.text };
  return o.result?.result?.value;
};
await send("Runtime.enable", {});

const SAMPLE = `(() => {
  const scroll = document.querySelector('.chatScroll');
  const comp = document.querySelector('.composerWrap');
  if (!scroll) return { err: 'no-scroll' };
  const sr = scroll.getBoundingClientRect();
  const cr = comp ? comp.getBoundingClientRect() : null;
  const act = document.querySelector('.activityCodex') || document.querySelector('.activityThinking');
  let a = { present: false };
  if (act) {
    const r = act.getBoundingClientRect();
    a = {
      present: true,
      visible: r.bottom <= sr.bottom + 2 && r.top >= sr.top - 80,
      belowFold: r.top >= sr.bottom,
      overlapComposer: cr ? (r.bottom > cr.top + 6 && r.top < cr.bottom) : false,
      title: ((act.querySelector('.activityCodexTitle') || act).textContent || '').trim().slice(0, 60),
    };
  }
  // streaming answer block: last assistant message while busy
  const msgs = document.querySelectorAll('.message.assistant');
  const last = msgs[msgs.length - 1];
  let stream = null;
  if (last) {
    const lr = last.getBoundingClientRect();
    const t = last.querySelector('.messageText');
    stream = {
      len: t ? (t.innerText || '').length : 0,
      // its live tail (bottom edge) is on screen
      bottomVisible: lr.bottom <= sr.bottom + 4 && lr.bottom >= sr.top,
    };
  }
  const btn = document.querySelector('.sendButton');
  const stopBtn = document.querySelector('.stopButton');
  return {
    // .stopButton exists ONLY while a turn is actually generating — the
    // send button is also disabled when the composer is
    // empty, which previously faked busy at idle.
    busy: Boolean(stopBtn),
    btnReady: Boolean(btn) && !btn.disabled,
    act: a,
    stream,
    scroll: { top: Math.round(scroll.scrollTop), dist: Math.round(scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight) },
    errCard: (() => { const e = document.querySelector('.errorCard .errorMessage'); return e ? e.textContent.slice(0, 100) : null; })(),
  };
})()`;
const sample = () => ev(SAMPLE);

async function waitReady() {
  // Ready to type: composer + textarea exist and the send button element is
  // rendered (it may be disabled until text is entered).
  for (let i = 0; i < 50; i++) {
    const s = await ev(`Boolean(document.querySelector('form.composer textarea') && document.querySelector('.sendButton')) && !document.querySelector('.stopButton')`);
    if (s === true) return true;
    await sleep(200);
  }
  return false;
}

async function typeText(text) {
  await ev(`(() => { const ta = document.querySelector('form.composer textarea'); if (!ta) return 'no-ta'; const set = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set; set.call(ta, ''); ta.dispatchEvent(new Event('input', { bubbles: true })); ta.focus(); return 'ok'; })()`);
  await sleep(150);
  await send("Input.insertText", { text });
  await sleep(200);
  // Verify the text actually landed before pressing Enter — a focus race
  // after New Chat clicks used to swallow the first send entirely.
  let len = await ev(`(document.querySelector('form.composer textarea') || { value: '' }).value.length`);
  if (typeof len !== "number" || len < 10) {
    await ev(`(() => { const ta = document.querySelector('form.composer textarea'); if (ta) ta.focus(); return true; })()`);
    await sleep(150);
    await send("Input.insertText", { text });
    await sleep(250);
    len = await ev(`(document.querySelector('form.composer textarea') || { value: '' }).value.length`);
  }
  // Wait for the send button to be enabled (it only enables with text).
  let sendable = false;
  for (let i = 0; i < 25; i++) {
    sendable = await ev(`(() => { const b = document.querySelector('.sendButton'); return Boolean(b) && !b.disabled && !document.querySelector('.stopButton'); })()`);
    if (sendable === true) break;
    await sleep(200);
  }
  await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", text: "\r", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
  await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
  return `len=${len} sendable=${sendable}`;
}

async function waitBusy(maxMs = 6000) {
  const start = Date.now();
  while (Date.now() - start < maxMs) {
    await sleep(200);
    const s = await sample();
    if (s && s.busy) return true;
  }
  return false;
}

async function settle(maxMs = 120000) {
  const start = Date.now();
  while (Date.now() - start < maxMs) {
    await sleep(500);
    const s = await sample();
    if (s && !s.busy && !s.err) return s;
    if (s && !s.busy && s.errCard) return s;
  }
  return null;
}

const results = {};

// ── fresh chat on the working Puter model ──────────────────────────────────
const saved = await ev(`window.latex.settings.save({ provider: 'puter', selectedModel: 'puter/gpt-4o-mini', autoSelectModel: false }).then(s => s.provider + '/' + s.selectedModel)`);
console.log("model:", saved);
console.log("newChat:", await ev(`(() => { const btn = Array.from(document.querySelectorAll('.sidebar button, .sidebar [role=button]')).find(b => (b.textContent || '').includes('New Chat')); if (btn) { btn.click(); return 'clicked'; } return 'not-found'; })()`));
await sleep(1200);

// ── 1) Streaming answer visibility + activity visibility during a long turn ─
console.log("\n=== STREAM-VIS: long response ===");
let ready = await waitReady();
await typeText("Write a detailed 250-word paragraph about the history of computers and how they changed the world.");
let busy = await waitBusy();
if (!busy) { console.log("  not busy, retrying Enter once..."); await typeText(""); await send("Input.insertText", { text: "Count from 1 to 35 slowly, each number on its own line with a short sentence after it." }); await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", text: "\r", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 }); await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 }); busy = await waitBusy(); }
console.log("busy:", busy);
if (busy) {
  const ss = [];
  const start = Date.now();
  while (Date.now() - start < 90000) {
    await sleep(250);
    const s = await sample();
    if (s && !s.err) ss.push(s);
    if (s && !s.busy) break;
  }
  const withAct = ss.filter((s) => s.act.present);
  const actVis = withAct.filter((s) => s.act.visible);
  const withStream = ss.filter((s) => s.stream && s.stream.len > 40); // answer actually flowing
  const streamVis = withStream.filter((s) => s.stream.bottomVisible);
  const below = withAct.filter((s) => s.act.belowFold);
  const overlap = ss.filter((s) => s.act.overlapComposer);
  const busySamples = ss.filter((s) => s.busy);
  const maxDist = Math.max(0, ...busySamples.map((s) => s.scroll.dist));
  const p1 = withAct.length >= 2 && actVis.length / withAct.length >= 0.9 && below.length === 0;
  const p2 = streamVis.length > 0 && streamVis.length / Math.max(1, withStream.length) >= 0.8;
  results.streamVis = { pass: p1 && p2 && overlap.length === 0 };
  console.log(`[stream-visible] act ${actVis.length}/${withAct.length} visible, below=${below.length}, overlap=${overlap.length}, maxDist=${maxDist} | streamTail ${streamVis.length}/${withStream.length} on-screen → ${results.streamVis.pass ? "PASS" : "FAIL"}`);
  const titles = [...new Set(withAct.map((s) => s.act.title))].slice(0, 5);
  console.log("  titles:", JSON.stringify(titles));
} else results.streamVis = { pass: false, note: "never busy" };
const s1 = await settle();
console.log("  settled:", s1 ? `busy=false dist=${s1.scroll.dist} err=${s1.errCard || "none"}` : "TIMEOUT");

// ── 2) Manual scroll respect during LIVE stream ────────────────────────────
console.log("\n=== SCROLL-RESPECT: live stream ===");
ready = await waitReady();
// FATTEN the conversation first: a settled long turn guarantees ≥1500px of
// overflow BEFORE the measured turn starts, so the scroll-up can get well
// beyond the 140px guard band while the measured turn is still streaming
// (measuring at turn-end races the live-panel unmount clamp instead).
console.log("  fattening conversation...");
await waitReady();
await typeText("Write a 1200-word essay about space exploration and its future.");
await settle();
console.log("  overflow now:", await ev(`(() => { const s = document.querySelector('.chatScroll'); return s.scrollHeight - s.clientHeight; })()`));

await typeText("Write a detailed 300-word paragraph about the history of the internet.");
busy = await waitBusy();
console.log("busy:", busy);
if (busy) {
  await sleep(400); // turn is streaming; conversation already tall
  const up = await ev(`(() => { const s = document.querySelector('.chatScroll'); s.scrollTop = Math.max(0, s.scrollTop - 700); return Math.round(s.scrollHeight - s.scrollTop - s.clientHeight); })()`);
  await sleep(250);
  const b1 = await sample();
  await sleep(900);
  const b2 = await sample();
  const stillStreaming = b2 && !b2.err && b2.busy;
  const stopped = b1 && b2 && b1.scroll.dist > 140 && b2.scroll.dist > 140 && stillStreaming;
  // Scroll back to bottom and VERIFY (retry): fast SSE bursts can grow the
  // conversation right after the assignment, and the pin may not have run yet.
  let backDist = -1;
  for (let i = 0; i < 5; i++) {
    await ev(`(() => { const s = document.querySelector('.chatScroll'); s.scrollTop = s.scrollHeight; return true; })()`);
    await sleep(200);
    const chk = await sample();
    if (chk && !chk.err) { backDist = chk.scroll.dist; if (backDist <= 60) break; }
  }
  const b3 = await sample();
  const resumed = b3 && !b3.err && b3.scroll.dist <= 60;
  // After settle the live panel collapses into the persisted message row,
  // so actVis only counts while the panel still exists.
  results.scrollRespect = { pass: Boolean(stopped && resumed), streamingAtCheck: stillStreaming };
  console.log(`  up→dist=${up} | +0.25s dist=${b1?.scroll?.dist} busy=${b1?.busy} | +1.15s dist=${b2?.scroll?.dist} busy=${b2?.busy} (stopped=${stopped}) | back→dist=${b3?.scroll?.dist} (resumed=${resumed})`);
  console.log(`[scroll-respect] ${results.scrollRespect.pass ? "PASS" : "FAIL"}`);
  await settle();
} else results.scrollRespect = { pass: false, note: "never busy" };

// ── 3) Fullscreen 1920x1080 — one quick turn ──────────────────────────────
console.log("\n=== FULLSCREEN 1920x1080 ===");
await send("Emulation.setDeviceMetricsOverride", { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false });
await sleep(600);
await waitReady();
await typeText("Write a 150-word paragraph about the history of artificial intelligence.");
busy = await waitBusy();
if (busy) {
  const ss = [];
  const start = Date.now();
  while (Date.now() - start < 60000) {
    await sleep(250);
    const s = await sample();
    if (s && !s.err) ss.push(s);
    if (s && !s.busy) break;
  }
  const wa = ss.filter((s) => s.act.present);
  const wv = wa.filter((s) => s.act.visible);
  const below = wa.filter((s) => s.act.belowFold);
  const overlap = ss.filter((s) => s.act.overlapComposer);
  results.fullscreen = { pass: wa.length > 0 && wv.length / wa.length >= 0.9 && below.length === 0 && overlap.length === 0 };
  console.log(`[fullscreen] act ${wv.length}/${wa.length} visible below=${below.length} overlap=${overlap.length} → ${results.fullscreen.pass ? "PASS" : "FAIL"}`);
  await settle();
} else results.fullscreen = { pass: false, note: "never busy" };
await send("Emulation.clearDeviceMetricsOverride", {});

console.log("\n===== SUMMARY =====");
for (const [k, v] of Object.entries(results)) console.log(k, "→", v.pass ? "PASS" : "FAIL", JSON.stringify(v.note || v));
console.log("EXCEPTIONS:", exceptions.length, JSON.stringify(exceptions.slice(0, 4)));
process.exit(0);
