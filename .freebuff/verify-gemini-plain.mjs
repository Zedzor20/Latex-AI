/** Plain Gemini text-only turn: isolates endpoint throttling from my file-payload edits. */
const PORT = 9230;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const l = await (await fetch(`http://127.0.0.1:${PORT}/json/list`, { signal: AbortSignal.timeout(6000) })).json();
const p = l.find((t) => t.type === "page");
const ws = new WebSocket(p.webSocketDebuggerUrl);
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

const results = [];
const rec = (n, p_, d) => { results.push({ n, p_ }); console.log(`${p_ ? "PASS" : "FAIL"} | ${n} | ${d}`); };

const before = await ev(`window.latex.settings.get().then(s => JSON.stringify({ provider: s.provider, selectedModel: s.selectedModel, auto: s.autoSelectModel }))`);
const B = JSON.parse(before);
console.log("human settings:", before);
try {
  const busy = await ev(`!!document.querySelector('.stopButton')`);
  if (busy === true) { rec("plain-gemini", false, "app busy — skipped"); }
  else {
    await ev(`window.latex.settings.save({ provider: 'gemini', selectedModel: 'models/gemini-3.6-flash', autoSelectModel: false }).then(() => true)`);
    await ev(`(() => { const b = [...document.querySelectorAll('.modeToggleBtn')].find(x => x.textContent.includes('Chat')); if (b && !b.classList.contains('active')) b.click(); return true; })()`);
    await sleep(500);
    await ev(`document.querySelector('button[title="New Chat"]')?.click(); true`);
    for (let i = 0; i < 40; i++) {
      const ok = await ev(`Boolean(document.querySelector('form.composer textarea') && document.querySelector('.sendButton') && !document.querySelector('.stopButton'))`);
      if (ok === true) break;
      await sleep(250);
    }
    // dismiss stale error card so a repeat reads as fresh
    await ev(`(() => { const card = document.querySelector('.errorCard'); if (card) { const b = card.querySelector('button'); if (b) b.click(); } return true; })()`);
    await sleep(500);
    const pre = await ev(`JSON.stringify({ regen: document.querySelectorAll('button[title="Regenerate"]').length, err: (document.querySelector('.errorCard .errorMessage') || { textContent: '' }).textContent })`);
    const P = JSON.parse(pre);
    await ev(`(() => { const ta = document.querySelector('form.composer textarea'); const set = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set; set.call(ta, ''); ta.dispatchEvent(new Event('input', { bubbles: true })); ta.focus(); return true; })()`);
    await sleep(150);
    await send("Input.insertText", { text: "Reply with only the word OK." });
    await sleep(250);
    await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", text: "\r", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
    await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
    let status = "timeout", err = "";
    const t0 = Date.now();
    while (Date.now() - t0 < 75000) {
      const s = await ev(`JSON.stringify({ stop: Boolean(document.querySelector('.stopButton')), regen: document.querySelectorAll('button[title="Regenerate"]').length, err: (document.querySelector('.errorCard .errorMessage') || { textContent: '' }).textContent })`);
      const o = JSON.parse(s);
      if (!o.stop && o.regen > P.regen) { status = "done"; break; }
      if (!o.stop && o.err && o.err !== P.err) { status = "error"; err = o.err; break; }
      await sleep(250);
    }
    await sleep(400);
    const out = await ev(`(() => {
      const nodes = [...document.querySelectorAll('.message.user, .message.assistant')];
      const u = nodes.find(n => n.classList.contains('user') && ((n.querySelector('.messageText') || {}).innerText || '').includes('Reply with only the word OK'));
      if (!u) return JSON.stringify({ found: false });
      const idx = nodes.indexOf(u);
      let asst = '';
      for (let j = idx + 1; j < nodes.length && j <= idx + 3; j++) if (nodes[j].classList.contains('assistant')) { asst = nodes[j].innerText || ''; break; }
      return JSON.stringify({ found: true, asst: asst.split('Finished').pop().slice(0, 200) });
    })()`);
    const m = JSON.parse(out);
    rec("plain Gemini text turn (NO file)", status === "done" && m.found && /ok/i.test(m.asst || ""), `turn=${status} err=${err.slice(0, 90)} reply="${(m.asst || "").replace(/\s+/g, " ").trim().slice(0, 80)}"`);
  }
} finally {
  const r = await ev(`window.latex.settings.save(${JSON.stringify({ provider: B.provider, selectedModel: B.selectedModel, autoSelectModel: B.auto })}).then(s => s.provider + '/' + s.selectedModel)`);
  console.log("restored ->", JSON.stringify(r));
}
const fails = results.filter((x) => !x.p_);
console.log(`\n==== ${results.length - fails.length}/${results.length} PASS ====`);
ws.close();
process.exit(fails.length ? 1 : 0);
