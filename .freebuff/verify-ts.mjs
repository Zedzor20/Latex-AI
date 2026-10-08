/** Corrected T+S: expand the thinking box during streaming; log eval exceptions. */
const PORT = 9233;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const rec = (name, pass, detail) => { results.push({ name, pass }); console.log(`${pass ? "PASS" : "FAIL"} | ${name} | ${detail}`); };

const lr = await fetch(`http://127.0.0.1:${PORT}/json/list`);
const page = (await lr.json()).find((t) => t.type === "page");
if (!page) { console.log("NO PAGE"); process.exit(1); }
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r) => (ws.onopen = r));
let id = 0;
const pending = new Map();
ws.onmessage = (e) => {
  const m = JSON.parse(e.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
};
const send = (m, p = {}) => new Promise((res) => { const i = ++id; pending.set(i, (x) => res(x.result)); ws.send(JSON.stringify({ id: i, method: m, params: p })); });
const ev = async (expression) => {
  const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) { console.log("EVAL-EX:", (r.exceptionDetails.exception && r.exceptionDetails.exception.description || r.exceptionDetails.text).split("\n")[0].slice(0, 160)); return undefined; }
  return (r.result || {}).value;
};
await send("Runtime.enable");
await send("Page.enable");

const orig = await ev(`window.latex.settings.get().then(s => JSON.stringify({ provider: s.provider, model: s.selectedModel, auto: s.autoSelectModel }))`);
console.log("original:", orig);
const O = JSON.parse(orig);

const typeAndSend = async (text) => {
  await ev(`(() => { const ta = document.querySelector('form.composer textarea'); const set = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set; set.call(ta, ''); ta.focus(); return 'ok'; })()`);
  await sleep(120);
  await send("Input.insertText", { text });
  await sleep(220);
  for (let i = 0; i < 25; i++) { const ok = await ev(`(() => { const b = document.querySelector('.sendButton'); return Boolean(b) && !b.disabled && !document.querySelector('.stopButton'); })()`); if (ok === true) break; await sleep(200); }
  await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
  await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
};

try {
  // ── T: reasoning stream, EXPAND the box, verify auto-follow ──────────
  await ev(`window.latex.settings.save({ provider: 'ollama', selectedModel: 'ollama/qwen3.5:0.8b', autoSelectModel: false }).then(() => true)`);
  await ev(`(() => { const b = [...document.querySelectorAll('button')].find(x => /New Chat/i.test(x.textContent || '')); if (b) b.click(); return Boolean(b); })()`);
  await sleep(900);
  await typeAndSend("Explain in full detail how JavaScript garbage collection works, thinking through every step carefully and thoroughly before you answer.");

  let overflow = 0, following = 0, samples = 0, sawBlock = 0, sawContent = false;
  const t0 = Date.now();
  while (Date.now() - t0 < 40000) {
    const raw = await ev(`(() => {
      const block = document.querySelector('.thinkingBlock');
      const tc = document.querySelector('.thinkingContent');
      const busy = Boolean(document.querySelector('.stopButton'));
      if (block && !tc) {
        const t = block.querySelector('.thinkingToggle');
        if (t) t.click(); // expand so the full reasoning is measurable
      }
      if (!tc) return JSON.stringify({ busy, block: Boolean(block), tc: false });
      return JSON.stringify({ busy, block: true, tc: true,
        scrollH: tc.scrollHeight, clientH: tc.clientHeight, top: Math.round(tc.scrollTop),
        following: tc.scrollTop + tc.clientHeight >= tc.scrollHeight - 28,
        len: (tc.innerText || '').length });
    })()`);
    if (raw === undefined) { await sleep(400); continue; }
    const s = JSON.parse(raw);
    if (s.block) sawBlock++;
    if (s.tc) {
      sawContent = true;
      samples++;
      if (s.scrollH > s.clientH) { overflow++; if (s.following) following++; }
    }
    if (!s.busy && Date.now() - t0 > 6000) break;
    if (Date.now() - t0 > 38000) break;
    await sleep(220);
  }
  const settle = await ev(`(() => {
    const tc = document.querySelector('.thinkingContent');
    if (!tc) return JSON.stringify({ exists: false });
    return JSON.stringify({ exists: true, scrollH: tc.scrollHeight, clientH: tc.clientHeight,
      top: Math.round(tc.scrollTop), atEnd: tc.scrollTop + tc.clientHeight >= tc.scrollHeight - 4,
      end: (tc.innerText || '').slice(-60) });
  })()`);
  const J = settle ? JSON.parse(settle) : { exists: false };
  console.log("settle:", settle, "| sawBlock samples:", sawBlock);
  rec("T1 reasoning overflowed the 320px box (end was at risk of clipping)", overflow > 0, `overflowing=${overflow}/${samples} sawBlock=${sawBlock}`);
  rec("T2 box auto-followed to the END while streaming", overflow > 0 && following === overflow, `following=${following}/${overflow}`);
  rec("T3 END of reasoning visible at settle", J.exists ? J.atEnd : false, settle || "no box");
  rec("T4 thinking block itself appeared during the turn", sawBlock > 0, `blockSamples=${sawBlock} contentSeen=${sawContent}`);

  // ── S: fresh turn, Stop early, read the error wording ────────────────
  for (let i = 0; i < 60; i++) { const b = await ev(`Boolean(document.querySelector('.stopButton'))`); if (b === false) break; await sleep(500); }
  await sleep(500);
  await typeAndSend("Write a very long story about a robot explorer.");
  await sleep(1300);
  const clicked = await ev(`(() => { const b = document.querySelector('.stopButton'); if (b) { b.click(); return true; } return false; })()`);
  await sleep(1500);
  const S = await ev(`(() => {
    const el = document.querySelector('.errorMessage');
    const txt = el ? (el.innerText || '') : '';
    return JSON.stringify({ msg: txt.slice(0, 200), busy: Boolean(document.querySelector('.stopButton')),
      composerUsable: (() => { const ta = document.querySelector('form.composer textarea'); return Boolean(ta) && !document.querySelector('.stopButton'); })() });
  })()`);
  console.log("stop:", "clicked=" + clicked, S);
  const Sj = S ? JSON.parse(S) : { msg: "", busy: true, composerUsable: false };
  rec("S1 composer usable after Stop", Sj.composerUsable === true && Sj.busy === false, `busy=${Sj.busy} usable=${Sj.composerUsable}`);
  rec("S2 error wording honest (stopped/timed out, no bare abort, no false qwen blame)",
    Sj.msg === "" || (/stopped before|timed out|did not respond/i.test(Sj.msg) && !/This operation was aborted\.?$/i.test(Sj.msg.trim())),
    `msg="${Sj.msg}"`);
} finally {
  await ev(`window.latex.settings.save(${JSON.stringify({ provider: O.provider, selectedModel: O.model, autoSelectModel: O.auto })}).then(s => s.provider + '/' + s.selectedModel)`).then((r) => console.log("restored:", JSON.stringify(r))).catch(() => console.log("restore failed"));
}

const pass = results.filter((r) => r.pass).length;
console.log(`\n==== ${pass}/${results.length} PASS ====`);
process.exit(pass === results.length ? 0 : 1);
