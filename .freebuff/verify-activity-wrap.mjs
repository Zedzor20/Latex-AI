/** Final wrap-up: OmniRoute live activity at fullscreen (1920×1080),
 *  mid-turn + settled screenshots, settle behavior, 0 exceptions. */
import fs from "node:fs";

const PORT = 9232;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const rec = (name, pass, detail) => { results.push({ name, pass }); console.log(`${pass ? "PASS" : "FAIL"} | ${name} | ${detail}`); };

const lr = await fetch(`http://127.0.0.1:${PORT}/json/list`);
const list = await lr.json();
const page = list.find((t) => t.type === "page");
if (!page) { console.log("NO PAGE"); process.exit(1); }
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r) => (ws.onopen = r));
let id = 0;
const pending = new Map();
const exceptions = [];
ws.onmessage = (e) => {
  const m = JSON.parse(e.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  if (m.method === "Runtime.exceptionThrown") {
    const d = m.params.exceptionDetails;
    exceptions.push((d.exception && d.exception.description || d.text || "").split("\n")[0].slice(0, 120));
  }
};
const send = (method, params = {}) => new Promise((res) => { const i = ++id; pending.set(i, (m) => res(m.result)); ws.send(JSON.stringify({ id: i, method, params })); });
const ev = (expression) => send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }).then((r) => (r.result || {}).value);
await send("Runtime.enable");
await send("Page.enable");

const orig = await ev(`window.latex.settings.get().then(s => JSON.stringify({ provider: s.provider, model: s.selectedModel, auto: s.autoSelectModel }))`);
console.log("original:", orig);
const O = JSON.parse(orig);

const shot = async (name) => {
  const s = await send("Page.captureScreenshot", { format: "png" });
  fs.writeFileSync(`.freebuff/${name}.png`, Buffer.from(s.data, "base64"));
  return name;
};

try {
  // OmniRoute + fullscreen
  await ev(`window.latex.settings.save({ provider: 'omniroute', selectedModel: 'omniroute/auto/cheap', autoSelectModel: false }).then(() => true)`);
  await send("Emulation.setDeviceMetricsOverride", { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false });
  await sleep(600);

  // New chat
  await ev(`(() => { const b = [...document.querySelectorAll('button')].find(x => /New Chat/i.test(x.textContent || '')); if (b) b.click(); return Boolean(b); })()`);
  await sleep(900);
  // wait composer ready
  for (let i = 0; i < 30; i++) { const ok = await ev(`Boolean(document.querySelector('form.composer textarea') && document.querySelector('.sendButton') && !document.querySelector('.stopButton'))`); if (ok) break; await sleep(250); }

  // send
  await ev(`(() => { const ta = document.querySelector('form.composer textarea'); if (!ta) return 'no'; const set = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set; set.call(ta, ''); ta.focus(); return 'ok'; })()`);
  await sleep(120);
  await send("Input.insertText", { text: "Explain briefly how a TCP three-way handshake works, in three short sentences." });
  await sleep(250);
  for (let i = 0; i < 25; i++) { const ok = await ev(`(() => { const b = document.querySelector('.sendButton'); return Boolean(b) && !b.disabled && !document.querySelector('.stopButton'); })()`); if (ok) break; await sleep(200); }
  const t0 = Date.now();
  await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
  await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });

  // watch 14s
  let firstAct = null, hidden = 0, n = 0, thinkSeen = null, streamSeen = null, shotLive = false;
  const titles = new Set();
  const t1 = Date.now();
  while (Date.now() - t1 < 14000) {
    const s = JSON.parse(await ev(`(() => {
      const comp = document.querySelector('.composerWrap');
      const scroll = document.querySelector('.chatScroll');
      const act = document.querySelector('.activityCodex') || document.querySelector('.activityThinking');
      const stop = Boolean(document.querySelector('.stopButton'));
      const tb = document.querySelector('.thinkingBlock');
      const thinkLen = tb ? (tb.innerText || '').length : 0;
      const streams = [...document.querySelectorAll('.message.assistant .messageText.markdown')];
      const stream = streams[streams.length - 1] || null;
      let a = null;
      if (act) { const r = act.getBoundingClientRect(); const cr = comp ? comp.getBoundingClientRect() : null; const sr = scroll ? scroll.getBoundingClientRect() : null;
        a = { h: Math.round(r.height), inViewport: r.top >= -1 && r.bottom <= window.innerHeight + 1,
          belowFold: sr ? r.top >= sr.bottom - 2 : false,
          behindComposer: cr ? (r.bottom > cr.top + 4 && r.top < cr.bottom) : false,
          text: (act.textContent || '').replace(/\\s+/g, ' ').slice(0, 50) }; }
      return JSON.stringify({ vh: window.innerHeight, vw: window.innerWidth, stop, thinkLen,
        title: (document.querySelector('.activityCodexTitle') || document.querySelector('.activityThinking') || { textContent: '' }).textContent.replace(/\\s+/g, ' ').replace(/\\.\\.\\./g, '…').trim().slice(0, 60),
        act: a, streamLen: stream ? (stream.innerText || '').length : 0 });
    })()`));
    n++;
    if (s.act) {
      titles.add(s.title);
      if (s.act.belowFold || s.act.behindComposer || s.act.h < 8) hidden++;
      if (firstAct === null && s.act.inViewport && !s.act.behindComposer && s.act.h >= 8) firstAct = { t: Date.now() - t0, h: s.act.h, vw: s.vw, vh: s.vh, text: s.act.text };
    }
    if (s.thinkLen > 0) { if (!thinkSeen) thinkSeen = { t: Date.now() - t0, len: s.thinkLen }; else thinkSeen.len = s.thinkLen; }
    if (s.streamLen > 0) { if (!streamSeen) streamSeen = { t: Date.now() - t0, len: s.streamLen }; else streamSeen.len = s.streamLen; }
    if (!shotLive && s.act && s.act.h >= 8 && Date.now() - t0 > 1500) { await shot("act-omni-live"); shotLive = true; }
    if (s.stop === false && Date.now() - t0 > 1500 && s.streamLen > 100) break; // settled with an answer
    await sleep(130);
  }
  rec("F1 OmniRoute: activity immediate (≤400ms, fullscreen)", Boolean(firstAct && firstAct.t <= 400), `first @${firstAct?.t ?? "never"}ms h=${firstAct?.h}px vh=${firstAct?.vh}`);
  rec("F2 OmniRoute: timer/steps updating live", titles.size >= 2, `titles=${JSON.stringify([...titles].slice(0, 5))}`);
  rec("F3 OmniRoute: never hidden (fullscreen 1920×1080)", hidden === 0, `hidden=${hidden}/${n}`);
  rec("F4 tokens streamed visibly (thinking or answer)", Boolean(thinkSeen || streamSeen), thinkSeen ? `thinking len=${thinkSeen.len} @${thinkSeen.t}ms` : (streamSeen ? `stream len=${streamSeen.len} @${streamSeen.t}ms` : "no tokens"));
  if (shotLive) rec("F5 live screenshot captured", true, "act-omni-live.png");
  if (firstAct) rec("F6 fullscreen geometry respected", firstAct.vh === 1080 && firstAct.vw === 1920, `vw=${firstAct.vw} vh=${firstAct.vh}`);

  // settle check
  for (let i = 0; i < 40; i++) { const busy = await ev(`Boolean(document.querySelector('.stopButton'))`); if (!busy) break; await sleep(500); }
  await sleep(900);
  const fin = JSON.parse(await ev(`(() => {
    const standalone = document.querySelector('.chatScroll > .activityCodex, .chatScroll > .activityThinking');
    const msgs = [...document.querySelectorAll('.message.assistant')];
    const last = msgs[msgs.length - 1];
    const row = last ? last.querySelector('.msgActivity') : null;
    const err = document.querySelector('.errorCard, .errorMessage, [class*="errorCard"]');
    return JSON.stringify({ standalone: Boolean(standalone), row: Boolean(row),
      rowText: ((row && row.textContent) || ((standalone && standalone.textContent) || '')).replace(/\\s+/g, ' ').slice(0, 60),
      err: Boolean(err), answer: last ? (last.innerText || '').slice(0, 60) : '' });
  })()`));
  await shot("act-omni-done");
  rec("F7 settle: activity collapsed or honest error row (no stuck Thinking)", !fin.standalone || /Request failed|Stopped/.test(fin.rowText), JSON.stringify(fin));
  rec("F8 no renderer exceptions", exceptions.length === 0, `exceptions=${exceptions.length}${exceptions.length ? " :: " + exceptions[0] : ""}`);
} finally {
  await ev(`window.latex.settings.save(${JSON.stringify({ provider: O.provider, selectedModel: O.model, autoSelectModel: O.auto })}).then(s => s.provider + '/' + s.selectedModel)`).then((r) => console.log("restored:", JSON.stringify(r))).catch((e) => console.log("restore failed"));
  await send("Emulation.clearDeviceMetricsOverride");
}

const pass = results.filter((r) => r.pass).length;
console.log(`\n==== ${pass}/${results.length} PASS ====`);
process.exit(pass === results.length ? 0 : 1);
