/** Per-sample diagnostic: one fresh OmniRoute turn, log every 130ms for 22s, NO early break.
 *  Columns: t | stop | send(disabled) | thinkLen | streamLen | act.h/below/behind | title */
const PORT = 9232;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const lr = await fetch(`http://127.0.0.1:${PORT}/json/list`);
const page = (await lr.json()).find((t) => t.type === "page");
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r) => (ws.onopen = r));
let id = 0;
const pending = new Map();
ws.onmessage = (e) => {
  const m = JSON.parse(e.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
};
const send = (method, params = {}) => new Promise((res) => { const i = ++id; pending.set(i, (m) => res(m.result)); ws.send(JSON.stringify({ id: i, method, params })); });
const ev = (expression) => send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }).then((r) => (r.result || {}).value);
await send("Runtime.enable");

// ensure omniroute model + new chat
const cfg = await ev(`window.latex.settings.save({ provider: 'omniroute', selectedModel: 'omniroute/auto/cheap', autoSelectModel: false }).then(s => s.provider + '/' + s.selectedModel)`);
console.log("model:", cfg);
await ev(`(() => { const b = [...document.querySelectorAll('button')].find(x => /New Chat/i.test(x.textContent || '')); if (b) b.click(); return Boolean(b); })()`);
await sleep(900);
for (let i = 0; i < 30; i++) { const ok = await ev(`Boolean(document.querySelector('form.composer textarea') && document.querySelector('.sendButton'))`); if (ok) break; await sleep(250); }

await ev(`(() => { const ta = document.querySelector('form.composer textarea'); if (!ta) return 'no'; const set = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set; set.call(ta, ''); ta.focus(); return 'ok'; })()`);
await sleep(120);
await send("Input.insertText", { text: "Give me one short paragraph about how DNS resolution works." });
await sleep(250);
for (let i = 0; i < 25; i++) { const ok = await ev(`(() => { const b = document.querySelector('.sendButton'); return Boolean(b) && !b.disabled && !document.querySelector('.stopButton'); })()`); if (ok) break; await sleep(200); }
const t0 = Date.now();
await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });

let prev = "";
for (let i = 0; i < 170; i++) { // ~22s
  const raw = await ev(`(() => {
    const comp = document.querySelector('.composerWrap');
    const scroll = document.querySelector('.chatScroll');
    const act = document.querySelector('.activityCodex') || document.querySelector('.activityThinking');
    const tb = document.querySelector('.thinkingBlock');
    const streams = [...document.querySelectorAll('.message.assistant .messageText.markdown')];
    const stream = streams[streams.length - 1] || null;
    let a = null;
    if (act) { const r = act.getBoundingClientRect(); const cr = comp ? comp.getBoundingClientRect() : null; const sr = scroll ? scroll.getBoundingClientRect() : null;
      a = { h: Math.round(r.height), below: sr ? r.top >= sr.bottom - 2 : false,
        behind: cr ? (r.bottom > cr.top + 4 && r.top < cr.bottom) : false }; }
    return JSON.stringify({
      stop: Boolean(document.querySelector('.stopButton')),
      send: Boolean(document.querySelector('.sendButton')),
      sendDis: (() => { const b = document.querySelector('.sendButton'); return b ? b.disabled : null; })(),
      thinkLen: tb ? (tb.innerText || '').length : 0,
      streamLen: stream ? (stream.innerText || '').length : 0,
      title: (document.querySelector('.activityCodexTitle') || document.querySelector('.activityThinking') || { textContent: '' }).textContent.replace(/\\s+/g, ' ').replace(/\\.\\.\\./g, '…').trim().slice(0, 46),
      act: a, err: Boolean(document.querySelector('[class*="errorCard"], [class*="ErrorMessage"]'))
    });
  })()`);
  const s = JSON.parse(raw);
  const line = `${String(Date.now() - t0).padStart(5)} | stop=${s.stop ? 1 : 0} send=${s.send ? 1 : 0}${s.sendDis === null ? "" : s.sendDis ? "D" : "E"} | think=${String(s.thinkLen).padStart(4)} stream=${String(s.streamLen).padStart(4)} | act=${s.act ? `${s.act.h}${s.act.below ? "B" : ""}${s.act.behind ? "C" : "-"}` : "null"}${s.err ? " ERR" : ""} | ${s.title}`;
  if (line.slice(6) !== prev.slice(6)) console.log(line); // print on any change
  prev = line;
  if (i > 10 && !s.stop && s.send && s.sendDis === false && s.streamLen > 50) { console.log("SETTLED-with-answer"); break; }
  if (i > 10 && !s.stop && s.err) { console.log("SETTLED-error"); break; }
  await sleep(130);
}
process.exit(0);
