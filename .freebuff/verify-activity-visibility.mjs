/**
 * Runtime suite — live Thinking/Activity visibility ABOVE the composer.
 *
 * Phases:
 *   A. Chat, long streaming response: sample geometry every 400ms while busy.
 *      Assert activity visible (inside .chatScroll viewport), never overlapping
 *      .composerWrap, and auto-follow keeps distance-to-bottom small.
 *   B. Manual scroll up during generation: follow must STOP; scroll back: resumes.
 *   C. Prompt 2 and 3: activity visible again (no first-message-only bug).
 *   D. Image attached: composer grows, activity still visible.
 *   E. Small window (900x620): still visible, no clipping.
 *   F. Main mode tool task: activity visible during tools; approval auto-clicked.
 */
const PORT = 9227;
const IMAGE = "C:\\Users\\user\\AppData\\Local\\Temp\\freebuff-desktop-pastes\\paste-1789837005920-9052.png";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const r = await fetch(`http://127.0.0.1:${PORT}/json/list`);
const list = await r.json();
const page = list.find((t) => t.type === "page");
if (!page) { console.log("NO PAGE"); process.exit(1); }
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
      h: Math.round(r.height),
      title: ((act.querySelector('.activityCodexTitle') || act.querySelector('.thinkingLabel') || act).textContent || '').trim().slice(0, 70),
    };
  }
  const msgs = document.querySelectorAll('.message.assistant');
  const last = msgs[msgs.length - 1];
  let stream = { len: 0, visible: null };
  if (last) {
    const t = last.querySelector('.messageText');
    const lr = last.getBoundingClientRect();
    stream = {
      len: t ? (t.innerText || '').length : 0,
      visible: lr.top < sr.bottom && lr.bottom > sr.top,
    };
  }
  return {
    busy: !document.querySelector('.sendButton'),
    act: a,
    stream,
    scroll: {
      top: Math.round(scroll.scrollTop),
      dist: Math.round(scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight),
    },
    composerTop: cr ? Math.round(cr.top) : null,
    scrollBottom: Math.round(sr.bottom),
    chips: document.querySelectorAll('.composerChips .chipThumb img').length,
  };
})()`;

async function sample() { return await ev(SAMPLE); }

async function typeText(text) {
  await ev(`(() => { const ta = document.querySelector('form.composer textarea'); if (!ta) return 'no-ta'; const set = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set; set.call(ta, ''); ta.dispatchEvent(new Event('input', { bubbles: true })); ta.focus(); return 'ok'; })()`);
  await sleep(150);
  await send("Input.insertText", { text });
  await sleep(150);
  await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", text: "\r", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
  await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
}

/** Sample every 400ms while busy. Also auto-approves Main-mode approval cards. */
async function watch(label, maxMs = 120000) {
  const samples = [];
  const start = Date.now();
  let approvalsClicked = 0;
  // wait for busy to begin
  let began = false;
  while (Date.now() - start < 8000) {
    await sleep(250);
    const s = await sample();
    if (s && s.busy) { began = true; samples.push(s); break; }
  }
  if (!began) { console.log(`[${label}] never went busy`); return { samples, started: false, approvalsClicked: 0 }; }
  while (Date.now() - start < maxMs) {
    await sleep(400);
    // auto-approve if a Main-mode approval card shows up
    const appr = await ev(`(() => {
      const card = document.querySelector('.approvalCard');
      if (!card) return false;
      const btns = Array.from(card.querySelectorAll('button'));
      const ok = btns.find(b => /approve|allow|yes/i.test(b.textContent || '')) || btns[0];
      if (ok) { ok.click(); return true; }
      return false;
    })()`);
    if (appr === true) approvalsClicked++;
    const s = await sample();
    if (s && !s.err) samples.push(s);
    if (s && !s.busy) break;
  }
  return { samples, started: true, approvalsClicked };
}

function report(label, w) {
  const ss = w.samples.filter((s) => !s.err);
  const withAct = ss.filter((s) => s.act.present);
  const visible = withAct.filter((s) => s.act.visible);
  const below = withAct.filter((s) => s.act.belowFold);
  const overlap = ss.filter((s) => s.act.overlapComposer);
  const busy = ss.filter((s) => s.busy);
  const dists = busy.map((s) => s.scroll.dist);
  const maxDist = dists.length ? Math.max(...dists) : -1;
  const medDist = dists.length ? dists.sort((a, b) => a - b)[Math.floor(dists.length / 2)] : -1;
  const titles = [...new Set(withAct.map((s) => s.act.title))].slice(0, 6);
  const pass = w.started && withAct.length > 0 && visible.length / withAct.length >= 0.9 && below.length === 0 && overlap.length === 0;
  console.log(`\n[${label}] ${pass ? "PASS" : "FAIL"} — samples=${ss.length} busy=${busy.length} actPresent=${withAct.length} visible=${visible.length} belowFold=${below.length} composerOverlap=${overlap.length} maxDist=${maxDist} medDist=${medDist}${w.approvalsClicked ? ` approvals=${w.approvalsClicked}` : ""}`);
  if (titles.length) console.log(`  titles: ${JSON.stringify(titles)}`);
  if (ss.length) {
    const last = ss[ss.length - 1];
    console.log(`  last: busy=${last.busy} act=${JSON.stringify(last.act)} streamLen=${last.stream.len} dist=${last.scroll.dist}`);
  }
  return { pass, stats: { withAct: withAct.length, visible: visible.length, below: below.length, overlap: overlap.length, maxDist } };
}

const results = {};

// ── Force known-good vision/gemini model + fresh chat ──────────────────────
// ── Pick a working model: Gemini is rate-limited right now, so prefer the
// Puter session (active) and auto-select from the real model registry.
// Falls back to Gemini if Puter has no models.
const saved = await ev(`(async () => {
  try {
    const models = await window.latex.ai.modelsForProvider('puter');
    const arr = Array.isArray(models) ? models : (models?.models || []);
    if (arr.length) {
      const vision = arr.find(m => m.supportsVision && /gpt-4o-mini|gpt-4o|gemini-2|flash/i.test(m.id || m.name || ''))
        || arr.find(m => m.supportsVision)
        || arr.find(m => /gpt-4o-mini|gpt-4o|flash|mini/i.test(m.id || m.name || ''))
        || arr[0];
      const id = vision.id || vision.name;
      const s = await window.latex.settings.save({ provider: 'puter', selectedModel: id, autoSelectModel: false });
      return 'puter/' + s.selectedModel + ' (registry=' + arr.length + ', visionPick=' + Boolean(vision.supportsVision) + ')';
    }
  } catch (e) {}
  const s = await window.latex.settings.save({ provider: 'gemini', selectedModel: 'models/gemini-flash-latest', autoSelectModel: false });
  return 'gemini/' + s.selectedModel;
})()`);
console.log("model:", saved);
await ev(`(() => { const b = document.querySelectorAll('.modeToggleBtn'); if (b[1] && b[0] && b[0].className.includes('active')) b[1].click(); return true; })()`); // switch to Chat if Main active
await sleep(400);
console.log("newChat:", await ev(`(() => { const btn = Array.from(document.querySelectorAll('.sidebar button, .sidebar [role=button]')).find(b => (b.textContent || '').includes('New Chat')); if (btn) { btn.click(); return 'clicked'; } return 'not-found'; })()`));
await sleep(1000);

// ── Phase A: long streaming response in Chat ───────────────────────────────
console.log("\n=== PHASE A: Chat long response ===");
await typeText("Count from 1 to 50 slowly, each number on its own line with a short sentence after it.");
results.A = report("A chat-long", await watch("A"));

// ── Phase B: manual scroll up must stop the follow ─────────────────────────
console.log("\n=== PHASE B: manual scroll respect ===");
await typeText("Now count from 51 to 80, each number on its own line with a short sentence.");
await sleep(2500); // let it get going
await ev(`(() => { const s = document.querySelector('.chatScroll'); s.scrollTop = Math.max(0, s.scrollTop - 700); return s.scrollTop; })()`);
await sleep(300);
const b1 = await sample();
await sleep(2500); // chunks flowing while user is "scrolled up"
const b2 = await sample();
await ev(`(() => { const s = document.querySelector('.chatScroll'); s.scrollTop = s.scrollHeight; return s.scrollTop; })()`);
await sleep(1200);
const b3 = await sample();
const stopped = b1 && b2 && !b1.err && !b2.err && b2.scroll.dist > 140;
const resumed = b3 && !b3.err && b3.scroll.dist <= 60;
console.log(`  after-up: dist=${b1?.scroll?.dist} (stays=${stopped}) | 2.5s later: dist=${b2?.scroll?.dist} | after-bottom: dist=${b3?.scroll?.dist} (resumed=${resumed})`);
results.B = { pass: stopped && resumed };
console.log(`[B scroll-respect] ${results.B.pass ? "PASS" : "FAIL"}`);
// wait for this turn to finish
for (let i = 0; i < 120; i++) { await sleep(500); const s = await sample(); if (s && !s.busy) break; }

// ── Phase C: prompts 2 and 3 ───────────────────────────────────────────────
console.log("\n=== PHASE C: prompt 2 ===");
await typeText("What are the three colors of the German flag? One line.");
results.C2 = report("C prompt2", await watch("C2", 60000));
console.log("\n=== PHASE C: prompt 3 ===");
await typeText("What is 17 times 23? Just the number.");
results.C3 = report("C prompt3", await watch("C3", 60000));

// ── Phase D: image attached → composer grows ───────────────────────────────
console.log("\n=== PHASE D: image attached ===");
await send("DOM.enable", {});
const doc = await send("DOM.getDocument", { depth: -1 });
const q = await send("DOM.querySelector", { nodeId: doc.result.root.nodeId, selector: "input[type=file][accept*='image/']" });
await send("DOM.setFileInputFiles", { files: [IMAGE], nodeId: q.result.nodeId });
await sleep(900);
const chipN = await ev(`document.querySelectorAll('.composerChips .chipThumb img').length`);
console.log("  chips:", chipN);
await typeText("Describe this image in one short sentence, then continue counting from 81 to 95 with a sentence each.");
results.D = report("D image", await watch("D", 90000));
results.D.chip = chipN === 1;
if (!results.D.chip) console.log("  IMAGE CHIP MISSING");

// ── Phase E: small window ──────────────────────────────────────────────────
console.log("\n=== PHASE E: small window 900x620 ===");
await send("Emulation.setDeviceMetricsOverride", { width: 900, height: 620, deviceScaleFactor: 1, mobile: false });
await sleep(600);
await typeText("Count from 96 to 110, each number on its own line with a short sentence.");
results.E = report("E small-window", await watch("E", 90000));
await send("Emulation.clearDeviceMetricsOverride", {});
await sleep(400);

// ── Phase F: Main mode tool task ───────────────────────────────────────────
console.log("\n=== PHASE F: Main mode tool task ===");
await ev(`(() => { const b = document.querySelectorAll('.modeToggleBtn'); if (b[0] && !b[0].className.includes('active')) b[0].click(); return true; })()`);
await sleep(600);
await typeText("Create a file named activity-visibility-test.txt in the workspace containing the text 'visible' and then read it back to confirm.");
results.F = report("F main-tools", await watch("F", 150000));

console.log("\n===== SUMMARY =====");
for (const [k, v] of Object.entries(results)) console.log(k, "→", v.pass ? "PASS" : "FAIL", JSON.stringify(v.stats || {}));
console.log("EXCEPTIONS:", exceptions.length, JSON.stringify(exceptions.slice(0, 4)));
process.exit(0);
