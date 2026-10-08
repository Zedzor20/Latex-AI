/**
 * Pixel-level repro of the user's screenshot conditions:
 *   - SMALL window (their crop ≈ 823x250 → test 1000x400),
 *   - EXISTING conversation (with history),
 *   - workspace chip attached (composer "+" → Workspace),
 *   - prompt "?" , model ollama/qwen3.5:0.8b, Chat mode.
 * Dense geometry samples + Page.captureScreenshot at 700ms / 3s / 9s.
 * Restores window size + original model at the end.
 */
import fs from "node:fs";
const PORT = 9231;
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

async function shoot(name) {
  const shot = await send("Page.captureScreenshot", { format: "png" });
  fs.writeFileSync(`.freebuff/${name}.png`, Buffer.from(shot.result.data, "base64"));
  console.log(`  [shot] .freebuff/${name}.png`);
}

const SAMPLE = `(() => {
  const comp = document.querySelector('.composerWrap');
  const scroll = document.querySelector('.chatScroll');
  const act = document.querySelector('.activityCodex') || document.querySelector('.activityThinking');
  const stop = Boolean(document.querySelector('.stopButton'));
  const stream = document.querySelector('.message.assistant .messageText.markdown');
  let a = null;
  if (act) {
    const r = act.getBoundingClientRect();
    const cr = comp ? comp.getBoundingClientRect() : null;
    const sr = scroll ? scroll.getBoundingClientRect() : null;
    a = {
      cls: act.className,
      text: (act.textContent || '').replace(/\\s+/g, ' ').slice(0, 60),
      rect: [Math.round(r.top), Math.round(r.bottom), Math.round(r.height)],
      inViewport: r.top >= 0 && r.bottom <= window.innerHeight + 1,
      belowFold: sr ? r.top >= sr.bottom - 2 : false,
      behindComposer: cr ? (r.bottom > cr.top + 4 && r.top < cr.bottom) : false,
      visible: (act.offsetWidth > 0 && act.offsetHeight > 0 && getComputedStyle(act).visibility !== 'hidden' && getComputedStyle(act).display !== 'none'),
    };
  }
  return JSON.stringify({
    vh: window.innerHeight, vw: window.innerWidth,
    stop, act: a,
    streamLen: stream ? (stream.innerText || '').length : null,
    scroll: scroll ? { top: Math.round(scroll.scrollTop), dist: Math.round(scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight), clientH: scroll.clientHeight, scrollH: scroll.scrollHeight, clientBottom: Math.round(scroll.getBoundingClientRect().bottom) } : null,
    compTop: comp ? Math.round(comp.getBoundingClientRect().top) : null,
    chips: [...document.querySelectorAll('.composerChips .chipName')].map(c => c.textContent),
    error: (document.querySelector('.errorCard .errorMessage') || { textContent: '' }).textContent || null,
    errorDetail: (document.querySelector('.errorCard') || { textContent: '' }).textContent.slice(0, 300) || null,
  });
})()`;

// ── setup ────────────────────────────────────────────────────────────────
const orig = await ev(`window.latex.settings.get().then(s => JSON.stringify({ provider: s.provider, model: s.selectedModel }))`);
console.log("original settings:", orig);
const O = JSON.parse(orig);

// small window like the user's
await send("Emulation.setDeviceMetricsOverride", { width: 1000, height: 400, deviceScaleFactor: 1, mobile: false });
await ev(`window.latex.settings.save({ provider: 'ollama', selectedModel: 'ollama/qwen3.5:0.8b', autoSelectModel: false }).then(() => true)`);
await ev(`(() => { const b = [...document.querySelectorAll('.modeToggleBtn')].find(x => x.textContent.includes('Chat')); if (b && !b.classList.contains('active')) b.click(); return true; })()`);
await sleep(600);

// open an EXISTING conversation with history (my A conv from file tests)
const opened = await ev(`(() => { const row = [...document.querySelectorAll('.recentRow')].find(e => (e.textContent || '').includes('MAGIC_NUMBER')); const btn = row && row.querySelector('button'); if (btn) btn.click(); return Boolean(btn); })()`);
console.log("opened existing conv:", opened);
await sleep(1000);

// attach workspace chip: composer "+" → Workspace
await ev(`(() => { const plus = [...document.querySelectorAll('.composer button, .composerWrap button')].find(b => (b.getAttribute('title') || '').toLowerCase().includes('context') || b.className.includes('contextMenu') || (b.textContent || '').trim() === '+'); if (plus) { plus.click(); return 'plus'; } return 'no-plus'; })()`);
await sleep(400);
const chipAdd = await ev(`(() => { const btns = [...document.querySelectorAll('button')]; const w = btns.find(b => (b.textContent || '').includes('Workspace') && b.closest('.contextMenu, .slashCommandMenu, [class*=menu]')); if (w) { w.click(); return 'workspace-btn'; } return 'no-btn'; })()`);
console.log("workspace chip add:", chipAdd);
await sleep(400);
let chips = await ev(`JSON.stringify([...document.querySelectorAll('.composerChips .chipName')].map(c => c.textContent))`);
console.log("chips:", chips);

// type ? and send
await ev(`(() => { const ta = document.querySelector('form.composer textarea'); if (!ta) return 'no-ta'; const set = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set; set.call(ta, ''); ta.dispatchEvent(new Event('input', { bubbles: true })); ta.focus(); return 'ok'; })()`);
await sleep(150);
await send("Input.insertText", { text: "?" });
await sleep(250);
let sendable = false;
for (let i = 0; i < 25; i++) {
  sendable = await ev(`(() => { const b = document.querySelector('.sendButton'); return Boolean(b) && !b.disabled && !document.querySelector('.stopButton'); })()`);
  if (sendable === true) break;
  await sleep(200);
}
console.log("sendable:", sendable);

const t0 = Date.now();
await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", text: "\r", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });

const shotsAt = [700, 3000, 9000];
const samples = [];
let shotIdx = 0;
let stopSeen = false;
while (Date.now() - t0 < 15000) {
  const raw = await ev(SAMPLE);
  let s; try { s = JSON.parse(raw); } catch { s = {}; }
  s.t = Date.now() - t0;
  samples.push(s);
  if (s.stop) stopSeen = true;
  if (shotIdx < shotsAt.length && s.t >= shotsAt[shotIdx]) {
    await shoot(`repro2-t${shotsAt[shotIdx]}`);
    shotIdx++;
  }
  await sleep(120);
}
console.log(`\nsamples: ${samples.length}, stop seen: ${stopSeen}`);
const withAct = samples.filter((s) => s.act);
const vis = withAct.filter((s) => s.act.inViewport && !s.act.behindComposer && s.act.visible);
const hidden = withAct.filter((s) => s.act && (s.act.belowFold || s.act.behindComposer || !s.act.visible));
console.log(`activity present: ${withAct.length}/${samples.length} | visible: ${vis.length} | hidden: ${hidden.length}`);
console.log(`first sample:`, JSON.stringify(samples[0]));
console.log(`mid sample:`, JSON.stringify(samples[Math.floor(samples.length / 2)]));
if (hidden[0]) console.log(`first HIDDEN:`, JSON.stringify(hidden[0]));
const texts = [...new Set(withAct.map((s) => s.act.text))];
console.log(`texts: ${JSON.stringify(texts.slice(0, 5))}`);
console.log(`exceptions: ${exceptions.length}${exceptions.length ? " — " + exceptions[0].slice(0, 200) : ""}`);

// restore
await send("Emulation.clearDeviceMetricsOverride", {});
await ev(`window.latex.settings.save(${JSON.stringify({ provider: O.provider, selectedModel: O.model, autoSelectModel: false })}).then(s => s.provider + '/' + s.selectedModel)`).then((r) => console.log("restored:", JSON.stringify(r)));
ws.close();
