/**
 * Suite v2 — retest only what run 1 could not validate:
 *   B. manual scroll-up respected during LIVE streaming, scroll-back resumes
 *   D. image attached (composer grows) — activity still visible above it
 *   E. small window 900x620 — activity visible, no clipping
 * Model: Puter with CORRECT provider/ prefix (providerOfModel needs it).
 * A/C/F already PASSed in run 2 (maxDist=0, belowFold=0, overlap=0).
 */
const PORT = 9227;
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
  const errCard = document.querySelector('.errorCard .errorMessage');
  return {
    busy: !document.querySelector('.sendButton'),
    act: a,
    err: errCard ? errCard.textContent.slice(0, 120) : null,
    scroll: { top: Math.round(scroll.scrollTop), dist: Math.round(scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight) },
    gap: cr ? Math.round(cr.top - sr.bottom) : null,
    chips: document.querySelectorAll('.composerChips .chipThumb img').length,
    taLen: (document.querySelector('form.composer textarea') || {}).value?.length ?? -1,
  };
})()`;
const sample = () => ev(SAMPLE);

async function typeText(text) {
  const ready = await ev(`(() => { const ta = document.querySelector('form.composer textarea'); if (!ta) return 'no-ta'; const set = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set; set.call(ta, ''); ta.dispatchEvent(new Event('input', { bubbles: true })); ta.focus(); return 'ok'; })()`);
  await sleep(150);
  await send("Input.insertText", { text });
  await sleep(180);
  await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", text: "\r", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
  await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
  return ready;
}

async function watch(label, maxMs) {
  const samples = [];
  const start = Date.now();
  let began = false;
  while (Date.now() - start < 9000) {
    await sleep(200);
    const s = await sample();
    if (s && s.busy) { began = true; samples.push(s); break; }
  }
  if (!began) {
    const s = await sample();
    console.log(`[${label}] NEVER BUSY — state: ${JSON.stringify(s)}`);
    return { samples, started: false };
  }
  while (Date.now() - start < maxMs) {
    await sleep(400);
    const s = await sample();
    if (s && !s.err) samples.push(s);
    if (s && !s.busy) break;
  }
  return { samples, started: true };
}

function report(label, w) {
  const ss = w.samples;
  const withAct = ss.filter((s) => s.act.present);
  const visible = withAct.filter((s) => s.act.visible);
  const below = withAct.filter((s) => s.act.belowFold);
  const overlap = ss.filter((s) => s.act.overlapComposer);
  const busy = ss.filter((s) => s.busy);
  const dists = busy.map((s) => s.scroll.dist);
  const maxDist = dists.length ? Math.max(...dists) : -1;
  const errs = [...new Set(ss.map((s) => s.err).filter(Boolean))];
  const pass = w.started && withAct.length > 0 && visible.length / withAct.length >= 0.9 && below.length === 0 && overlap.length === 0;
  console.log(`[${label}] ${pass ? "PASS" : "FAIL"} — samples=${ss.length} busy=${busy.length} act=${withAct.length} visible=${visible.length} below=${below.length} overlap=${overlap.length} maxDist=${maxDist}${errs.length ? ` errors=${JSON.stringify(errs)}` : ""}`);
  const titles = [...new Set(withAct.map((s) => s.act.title))].slice(0, 5);
  if (titles.length) console.log(`  titles: ${JSON.stringify(titles)}`);
  return { pass, stats: { withAct: withAct.length, visible: visible.length, below: below.length, overlap: overlap.length, maxDist } };
}

// ── Model: Puter, CORRECTLY prefixed so providerOfModel routes to puter ────
const saved = await ev(`(async () => {
  try {
    const models = await window.latex.ai.modelsForProvider('puter');
    const arr = Array.isArray(models) ? models : (models?.models || []);
    const idOf = (m) => m.id || m.name || '';
    const pick =
      arr.find(m => idOf(m) === 'gpt-4o-mini') ||
      arr.find(m => /gpt-4o-mini/.test(idOf(m))) ||
      arr.find(m => m.supportsVision && /gpt-4o$|gemini-.*flash|claude-3\\.5-sonnet|qwen2\\.5-vl/i.test(idOf(m)) && !/exp|preview|test/i.test(idOf(m))) ||
      arr.find(m => m.supportsVision && !/exp|preview|test/i.test(idOf(m)));
    if (!pick) return 'NO-PUTER-MODEL registry=' + arr.length;
    const raw = idOf(pick);
    const qualified = raw.startsWith('puter/') ? raw : 'puter/' + raw;
    const s = await window.latex.settings.save({ provider: 'puter', selectedModel: qualified, autoSelectModel: false });
    return s.provider + '/' + s.selectedModel;
  } catch (e) { return 'ERR:' + e; }
})()`);
console.log("model:", saved);
if (String(saved).startsWith("ERR") || String(saved).includes("NO-")) { console.log("cannot pick model — abort"); process.exit(2); }

// fresh chat
console.log("newChat:", await ev(`(() => { const btn = Array.from(document.querySelectorAll('.sidebar button, .sidebar [role=button]')).find(b => (b.textContent || '').includes('New Chat')); if (btn) { btn.click(); return 'clicked'; } return 'not-found'; })()`));
await sleep(1000);
const results = {};

// ── B: scroll respect during LIVE stream ───────────────────────────────────
console.log("\n=== PHASE B: manual scroll respect (live stream) ===");
const bType = await typeText("Count from 1 to 40 slowly, each number on its own line with a short sentence after it.");
let wentBusy = false;
for (let i = 0; i < 30; i++) { await sleep(200); const s = await sample(); if (s && s.busy) { wentBusy = true; break; } }
console.log("  type:", bType, "busy:", wentBusy);
if (wentBusy) {
  await sleep(2000);
  const up = await ev(`(() => { const s = document.querySelector('.chatScroll'); s.scrollTop = Math.max(0, s.scrollTop - 700); return { top: Math.round(s.scrollTop), dist: Math.round(s.scrollHeight - s.scrollTop - s.clientHeight) }; })()`);
  await sleep(400);
  const b1 = await sample();
  await sleep(2500);
  const b2 = await sample();
  const down = await ev(`(() => { const s = document.querySelector('.chatScroll'); s.scrollTop = s.scrollHeight; return true; })()`);
  await sleep(1000);
  const b3 = await sample();
  const stopped = b1 && b2 && !b1.err && !b2.err && b2.scroll.dist > 140;
  const resumed = b3 && !b3.err && b3.scroll.dist <= 60;
  console.log(`  up=${JSON.stringify(up?.scroll)} → after400ms dist=${b1?.scroll?.dist} → after2.5s dist=${b2?.scroll?.dist} (stopped=${stopped}) | back-bottom → dist=${b3?.scroll?.dist} (resumed=${resumed}) actVisible=${b3?.act?.visible}`);
  results.B = { pass: stopped && resumed };
  console.log(`[B scroll-respect] ${results.B.pass ? "PASS" : "FAIL"}`);
  // let the turn settle
  for (let i = 0; i < 90; i++) { await sleep(500); const s = await sample(); if (s && !s.busy) break; }
} else results.B = { pass: false, note: "never busy" };

// ── D: image attached → composer taller ────────────────────────────────────
console.log("\n=== PHASE D: image attached ===");
await send("DOM.enable", {});
const doc = await send("DOM.getDocument", { depth: -1 });
const q = await send("DOM.querySelector", { nodeId: doc.result.root.nodeId, selector: "input[type=file][accept*='image/']" });
await send("DOM.setFileInputFiles", { files: [IMAGE], nodeId: q.result.nodeId });
await sleep(900);
const chipN = await ev(`document.querySelectorAll('.composerChips .chipThumb img').length`);
console.log("  chips:", chipN);
const dType = await typeText("Describe this image in one short sentence, then count from 41 to 55 with a sentence each.");
const wD = await watch("D image", 90000);
results.D = report("D image", wD);
results.D.chip = chipN === 1;
console.log("  type:", dType, "chip:", chipN);

// ── E: small window ────────────────────────────────────────────────────────
console.log("\n=== PHASE E: small window 900x620 ===");
await send("Emulation.setDeviceMetricsOverride", { width: 900, height: 620, deviceScaleFactor: 1, mobile: false });
await sleep(700);
const eType = await typeText("Count from 56 to 70, each number on its own line with a short sentence.");
const wE = await watch("E small-window", 90000);
results.E = report("E small-window", wE);
console.log("  type:", eType);
await send("Emulation.clearDeviceMetricsOverride", {});

console.log("\n===== SUMMARY =====");
for (const [k, v] of Object.entries(results)) console.log(k, "→", v.pass ? "PASS" : "FAIL", JSON.stringify(v.stats || v.note || {}));
console.log("EXCEPTIONS:", exceptions.length, JSON.stringify(exceptions.slice(0, 4)));
process.exit(0);
