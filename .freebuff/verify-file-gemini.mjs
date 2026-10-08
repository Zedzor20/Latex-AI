/**
 * Gemini file-path live test (the geminiProvider replay edits were only
 * code-verified so far). Saves the human's CURRENT provider/model, switches
 * to Gemini, runs ONE file-attach turn (compact card + must answer 4242),
 * then restores the human's exact selection.
 */
const PORT = 9230;
const DIR = `${process.cwd()}\\.freebuff\\filetest`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const l = await (await fetch(`http://127.0.0.1:${PORT}/json/list`, { signal: AbortSignal.timeout(8000) })).json();
const page = l.find((t) => t.type === "page");
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
let id = 0;
const pend = new Map();
ws.onmessage = (e) => { const m = JSON.parse(typeof e.data === "string" ? e.data : e.data.toString()); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } };
const send = (method, params) => new Promise((res) => { const i = ++id; pend.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async (x) => {
  const o = await send("Runtime.evaluate", { expression: x, returnByValue: true, awaitPromise: true });
  if (o.result?.exceptionDetails) return { err: o.result.exceptionDetails.exception?.description || o.result.exceptionDetails.text };
  return o.result?.result?.value;
};
await send("Runtime.enable", {});
await send("DOM.enable", {});

const results = [];
const rec = (name, pass, detail) => { results.push({ name, pass }); console.log(`${pass ? "PASS" : "FAIL"} | ${name} | ${detail}`); };
const clean = (s) => (s || "").replace(/\s+/g, " ").trim();

async function idleWait(maxMs = 45000) {
  const t0 = Date.now(); let stable = 0;
  while (Date.now() - t0 < maxMs) {
    const busy = await ev(`!!document.querySelector('.stopButton')`);
    if (busy === true) { stable = 0; } else { stable += 1; if (stable >= 5) return true; }
    await sleep(300);
  }
  return false;
}

// 1) save the human's current selection
const before = await ev(`window.latex.settings.get().then(s => JSON.stringify({ provider: s.provider, selectedModel: s.selectedModel, auto: s.autoSelectModel }))`);
const B = JSON.parse(before);
console.log("human settings:", before);

const restored = { done: false };
async function restore() {
  if (restored.done) return;
  restored.done = true;
  const r = await ev(`window.latex.settings.save(${JSON.stringify({ provider: B.provider, selectedModel: B.selectedModel, autoSelectModel: B.auto })}).then(s => s.provider + '/' + s.selectedModel)`);
  console.log("restored ->", JSON.stringify(r));
}

try {
  const idle = await idleWait();
  rec("idle gate", idle, idle ? "app idle" : "human busy — skipping");
  if (idle) {
    // 2) switch to Gemini
    const GEM_MODEL = process.argv[2] || "models/gemini-flash-latest";
    const sw = await ev(`window.latex.settings.save({ provider: 'gemini', selectedModel: ${JSON.stringify(GEM_MODEL)}, autoSelectModel: false }).then(s => s.provider + '/' + s.selectedModel)`);
    console.log("gemini ->", JSON.stringify(sw));
    // Gemini "high demand" spikes are temporary — brief cool down only;
    // the model is re-asserted RIGHT BEFORE Enter so a human model-switch
    // during the window can't race this turn.
    await sleep(3000);

    // 3) Chat mode + New Chat
    await ev(`(() => { const b = [...document.querySelectorAll('.modeToggleBtn')].find(x => x.textContent.includes('Chat')); if (b && !b.classList.contains('active')) b.click(); return true; })()`);
    await sleep(600);
    await ev(`document.querySelector('button[title="New Chat"]')?.click(); true`);
    for (let i = 0; i < 40; i++) {
      const ok = await ev(`Boolean(document.querySelector('form.composer textarea') && document.querySelector('.sendButton') && !document.querySelector('.stopButton'))`);
      if (ok === true) break;
      await sleep(250);
    }

    // 4) attach test.txt
    const doc = await send("DOM.getDocument", { depth: -1 });
    const q = await send("DOM.querySelector", { nodeId: doc.result.root.nodeId, selector: "input[type=file]" });
    await send("DOM.setFileInputFiles", { files: [`${DIR}\\test.txt`], nodeId: q.result.nodeId });
    let chip = false;
    for (let i = 0; i < 30; i++) {
      chip = await ev(`[...document.querySelectorAll('.composerChips .chipName')].some(c => c.textContent === 'test.txt')`);
      if (chip === true) break;
      await sleep(200);
    }
    rec("gemini: chip attached", chip === true, chip ? "test.txt chip visible" : "chip never appeared");

    // 5) send (dismiss any prior error card first so a repeated error
    // counts as FRESH — identical text would otherwise look unchanged)
    await ev(`(() => { const card = document.querySelector('.errorCard'); if (card) { const b = [...card.querySelectorAll('button')].find(x => /retry|dismiss|close|try again|✕|×/i.test(x.textContent || x.title || '')) || card.querySelector('button'); if (b) b.click(); } return true; })()`);
    await sleep(600);
    const pre = await ev(`JSON.stringify({ regen: document.querySelectorAll('button[title="Regenerate"]').length, err: (document.querySelector('.errorCard .errorMessage') || { textContent: '' }).textContent })`);
    const P = JSON.parse(pre);
    const Q = "What is the MAGIC_NUMBER in the attached file? Reply with only the number.";
    await ev(`(() => { const ta = document.querySelector('form.composer textarea'); const set = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set; set.call(ta, ''); ta.dispatchEvent(new Event('input', { bubbles: true })); ta.focus(); return true; })()`);
    await sleep(150);
    await send("Input.insertText", { text: Q });
    await sleep(250);
    // re-assert gemini immediately before send (defeats mid-run model switches)
    const GEM2 = process.argv[2] || "models/gemini-flash-latest";
    await ev(`window.latex.settings.save({ provider: 'gemini', selectedModel: ${JSON.stringify(GEM2)}, autoSelectModel: false }).then(() => true)`);
    await sleep(150);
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

    // 6) read pair
    const out = await ev(`(() => {
      const nodes = [...document.querySelectorAll('.message.user, .message.assistant')];
      const u = nodes.find(n => n.classList.contains('user') && ((n.querySelector('.messageText') || {}).innerText || '').includes('MAGIC_NUMBER in the attached'));
      if (!u) return JSON.stringify({ found: false });
      const idx = nodes.indexOf(u);
      let asst = '';
      for (let j = idx + 1; j < nodes.length && j <= idx + 3; j++) {
        if (nodes[j].classList.contains('assistant')) { asst = nodes[j].innerText || ''; break; }
      }
      const card = u.querySelector('.fileAttachCard .fileAttachName');
      const text = ((u.querySelector('.messageText') || {}).innerText || '');
      const nodes2 = nodes;
      let label = '';
      for (let j = idx + 1; j < nodes2.length && j <= idx + 3; j++) {
        if (nodes2[j].classList.contains('assistant')) { const l = nodes2[j].querySelector('.messageModelLabel'); label = l ? l.textContent : ''; break; }
      }
      const leaked = ['LINE_MARKER_ALPHA', 'LINE_MARKER_BRAVO', 'Project notes for the Latex'].filter(k => text.includes(k));
      return JSON.stringify({ found: true, len: text.length, card: card ? card.textContent : null, leaked, asst: asst.split('Finished').pop().slice(0, 300), model: label });
    })()`);
    const m = JSON.parse(out);
    rec("gemini: card + compact", m.found && m.card === "test.txt" && m.len < 400 && m.leaked.length === 0, `card=${m.card} len=${m.len} leaked=${(m.leaked || []).join(',') || 'none'} turn=${status}${err ? " err=" + clean(err).slice(0, 80) : ""}`);
    rec("gemini: turn served by GEMINI + READ file (4242)", m.found && /4242/.test(m.asst || "") && /gemini/i.test(m.model || ""), `model=${JSON.stringify(m.model)} reply: "${clean(m.asst).slice(0, 130)}"`);
  }
} finally {
  await restore();
}

const fails = results.filter((x) => !x.pass);
console.log(`\n==== ${results.length - fails.length}/${results.length} PASS ====`);
ws.close();
process.exit(fails.length ? 1 : 0);
