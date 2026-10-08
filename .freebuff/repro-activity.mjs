/**
 * Reproduce + measure the "no visible Thinking/Activity during generation" bug.
 * Scenario = screenshot: Chat mode, Ollama qwen3.5, prompt sent, STOP showing.
 *
 * Samples every ~150ms from the Enter press:
 *   - busy state, activity element (exists/class/text/rect), composer rect,
 *   - belowFold / overlapComposer, streamMsg length, scroll position,
 *   - DOM order of activity vs streaming message, timer text evolution.
 * Runs TWO consecutive prompts (spec: every prompt, not just the first).
 */
const PORT = 9230;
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

const SAMPLE = `(() => {
  const comp = document.querySelector('.composerWrap');
  const scroll = document.querySelector('.chatScroll');
  const act = document.querySelector('.activityCodex') || document.querySelector('.activityThinking');
  const stream = document.querySelector('.message.assistant .messageText.markdown');
  const stop = Boolean(document.querySelector('.stopButton'));
  let a = null;
  if (act) {
    const r = act.getBoundingClientRect();
    const cr = comp ? comp.getBoundingClientRect() : null;
    const sr = scroll ? scroll.getBoundingClientRect() : null;
    a = {
      cls: act.className,
      text: (act.textContent || '').replace(/\\s+/g, ' ').slice(0, 70),
      top: Math.round(r.top), bottom: Math.round(r.bottom),
      inViewport: r.top >= 0 && r.bottom <= window.innerHeight + 1,
      belowFold: sr ? r.top >= sr.bottom - 2 : r.top >= window.innerHeight,
      behindComposer: cr ? (r.bottom > cr.top + 4 && r.top < cr.bottom) : false,
      zeroArea: r.height < 4,
      domIdx: [...act.parentElement.children].indexOf(act),
    };
  }
  return JSON.stringify({
    stop,
    act: a,
    streamLen: stream ? (stream.innerText || '').length : null,
    order: (() => {
      const s = document.querySelector('.thinkingBlock');
      const sm = document.querySelector('.message.assistant');
      const ac = document.querySelector('.activityCodex') || document.querySelector('.activityThinking');
      const u = [...document.querySelectorAll('.message.user')].pop();
      const idx = (el) => el ? [...el.parentElement.parentElement.children].indexOf(el.parentElement) : null;
      // document order via compare
      if (ac && sm) return (ac.compareDocumentPosition(sm) & Node.DOCUMENT_POSITION_FOLLOWING) ? 'activity-before-stream' : 'stream-before-activity';
      return ac ? 'activity-only' : (sm ? 'stream-only' : 'none');
    })(),
    scroll: scroll ? {
      top: Math.round(scroll.scrollTop),
      dist: Math.round(scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight),
      h: Math.round(scroll.clientHeight),
      sh: Math.round(scroll.scrollHeight),
      clientBottom: Math.round(scroll.getBoundingClientRect().bottom),
      compTop: comp ? Math.round(comp.getBoundingClientRect().top) : null,
      vh: window.innerHeight,
    } : null,
  });
})()`;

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

async function runPrompt(label, text) {
  const ready = await typeText(text);
  const t0 = Date.now();
  await pressEnter();
  const samples = [];
  let firstActVisible = null;
  let firstStop = null;
  let firstStream = null;
  let doneAt = null;
  let wasStop = false;
  while (Date.now() - t0 < 60000) {
    const raw = await ev(SAMPLE);
    let s; try { s = JSON.parse(raw); } catch { s = { parseErr: raw }; }
    s.t = Date.now() - t0;
    samples.push(s);
    if (s.stop && firstStop === null) firstStop = s.t;
    if (s.stop) wasStop = true;
    if (s.act && s.act.inViewport && !s.act.behindComposer && firstActVisible === null) firstActVisible = { t: s.t, text: s.act.text, cls: s.act.cls };
    if (s.streamLen && s.streamLen > 0 && firstStream === null) firstStream = s.t;
    if (wasStop && !s.stop && doneAt === null) { doneAt = s.t; break; }
    await sleep(150);
  }
  // final state after settle
  await sleep(800);
  const finalRaw = await ev(SAMPLE);
  let fin; try { fin = JSON.parse(finalRaw); } catch { fin = {}; }
  const collapsed = await ev(`(() => { const ac = document.querySelector('.activityCodex'); const msg = [...document.querySelectorAll('.message.assistant')].pop(); const row = msg ? msg.querySelector('.activityCodex') : null; return JSON.stringify({ standalone: Boolean(ac), inMessage: Boolean(row), text: ((row || ac) || {textContent:''}).textContent.replace(/\\s+/g,' ').slice(0,60) }); })()`);

  console.log(`\n── ${label} ──`);
  console.log(`  send-button ready: ${ready}`);
  console.log(`  stop appeared at: ${firstStop ?? 'NEVER'}ms`);
  console.log(`  activity VISIBLE (in viewport, not behind composer): ${firstActVisible ? firstActVisible.t + 'ms — "' + firstActVisible.text + '" [' + firstActVisible.cls + ']' : 'NEVER'}`);
  console.log(`  first stream tokens: ${firstStream ?? 'none'}ms   turn ended: ${doneAt ?? 'timeout'}ms`);
  const vis = samples.filter((s) => s.act && s.act.inViewport && !s.act.behindComposer);
  const hidden = samples.filter((s) => s.act && (s.act.belowFold || s.act.behindComposer));
  const noAct = samples.filter((s) => !s.act);
  console.log(`  samples: ${samples.length} | visible:${vis.length} hidden(below/behind):${hidden.length} NO-ELEMENT:${noAct.length}`);
  // timer evolution
  const texts = [...new Set(samples.filter((s) => s.act).map((s) => s.act.text))];
  console.log(`  activity texts seen: ${JSON.stringify(texts.slice(0, 6))}`);
  const orders = [...new Set(samples.map((s) => s.order))];
  console.log(`  DOM order: ${JSON.stringify(orders)}`);
  const sampleMid = samples[Math.floor(samples.length / 2)];
  if (sampleMid) console.log(`  mid-turn scroll: ${JSON.stringify(sampleMid.scroll)}`);
  const firstHidden = hidden[0];
  if (firstHidden) console.log(`  FIRST HIDDEN @${firstHidden.t}: ${JSON.stringify(firstHidden.act)}`);
  const firstNoEl = noAct[0];
  if (firstNoEl && firstNoEl.stop) console.log(`  NO ELEMENT while STOP showing @${firstNoEl.t}: ${JSON.stringify(firstNoEl.scroll)}`);
  console.log(`  final: ${finalRaw}`);
  console.log(`  collapsed row: ${collapsed}`);
  return { firstActVisible, doneAt, hidden: hidden.length, noActWhileStop: noAct.filter((s) => s.stop).length, samples: samples.length };
}

// ── setup ────────────────────────────────────────────────────────────────
const before = await ev(`window.latex.settings.get().then(s => JSON.stringify({ provider: s.provider, model: s.selectedModel }))`);
console.log("settings:", before);
const saved = await ev(`window.latex.settings.save({ provider: 'ollama', selectedModel: 'ollama/qwen3.5:0.8b', autoSelectModel: false }).then(s => s.provider + '/' + s.selectedModel)`);
console.log("model ->", JSON.stringify(saved));
await ev(`(() => { const b = [...document.querySelectorAll('.modeToggleBtn')].find(x => x.textContent.includes('Chat')); if (b && !b.classList.contains('active')) b.click(); return true; })()`);
await sleep(600);
await ev(`document.querySelector('button[title="New Chat"]')?.click(); true`);
for (let i = 0; i < 40; i++) {
  const ok = await ev(`Boolean(document.querySelector('form.composer textarea') && document.querySelector('.sendButton') && !document.querySelector('.stopButton'))`);
  if (ok === true) break;
  await sleep(250);
}

const r1 = await runPrompt("PROMPT 1", "Explain how Minecraft redstone works in detail.");
const r2 = await runPrompt("PROMPT 2", "Now give me three advanced redstone circuit ideas.");

console.log(`\nexceptions: ${exceptions.length}${exceptions.length ? " — " + exceptions[0].slice(0, 200) : ""}`);
console.log(`\nP1 activity visible: ${r1.firstActVisible ? "YES @" + r1.firstActVisible.t + "ms" : "NO"} | hidden samples: ${r1.hidden} | no-element-while-busy: ${r1.noActWhileStop}`);
console.log(`P2 activity visible: ${r2.firstActVisible ? "YES @" + r2.firstActVisible.t + "ms" : "NO"} | hidden samples: ${r2.hidden} | no-element-while-busy: ${r2.noActWhileStop}`);
ws.close();
