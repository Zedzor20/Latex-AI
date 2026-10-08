/** Verify the four reported fixes live (CDP 9233):
 *  L  right-side void gone (chatScroll fills; rail 160px; no dead zone) at natural + 1920
 *  C  composer text top-aligned with typed multi-line text (screenshot)
 *  T  thinking box auto-follows to the END of reasoning while streaming
 *  S  Stop -> error card uses the new neutral/attributed wording (no false qwen blame)
 */
import fs from "node:fs";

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
const exceptions = [];
ws.onmessage = (e) => {
  const m = JSON.parse(e.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  if (m.method === "Runtime.exceptionThrown") {
    const d = m.params.exceptionDetails;
    exceptions.push((d.exception && d.exception.description || d.text || "").split("\n")[0].slice(0, 120));
  }
};
const send = (m, p = {}) => new Promise((res) => { const i = ++id; pending.set(i, (x) => res(x.result)); ws.send(JSON.stringify({ id: i, method: m, params: p })); });
const ev = (expression) => send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }).then((r) => (r.result || {}).value);
const shot = async (name) => { const s = await send("Page.captureScreenshot", { format: "png" }); fs.writeFileSync(`.freebuff/${name}.png`, Buffer.from(s.data, "base64")); };
await send("Runtime.enable");
await send("Page.enable");

const orig = await ev(`window.latex.settings.get().then(s => JSON.stringify({ provider: s.provider, model: s.selectedModel, auto: s.autoSelectModel }))`);
console.log("original:", orig);
const O = JSON.parse(orig);

const layoutProbe = `(() => {
  const cs = document.querySelector('.chatScroll');
  const tl = document.querySelector('.chatTimelineRight');
  const msgs = [...document.querySelectorAll('.message')];
  const last = msgs[msgs.length - 1];
  const r = cs ? cs.getBoundingClientRect() : null;
  const tr = tl ? tl.getBoundingClientRect() : null;
  const mr = last ? last.getBoundingClientRect() : null;
  const gapRailToEdge = tr ? Math.round(window.innerWidth - (tr.left + tr.width)) : null;
  let centered = null;
  if (r && mr) {
    const left = Math.round(mr.left - r.left), right = Math.round(r.right - mr.right);
    centered = { left, right, delta: Math.abs(left - right) };
  }
  return JSON.stringify({ vw: window.innerWidth,
    chatScroll: r ? { left: Math.round(r.left), w: Math.round(r.width), right: Math.round(r.right) } : null,
    rail: tr ? { left: Math.round(tr.left), w: Math.round(tr.width) } : null,
    gapRailToEdge, centered });
})()`;

try {
  // ── L: open a prompted conversation, measure natural layout ──────────
  await ev(`(() => { const row = [...document.querySelectorAll('.recentRow')].find(e => (e.textContent || '').includes('TCP three-way')); const b = row && row.querySelector('button'); if (b) b.click(); return Boolean(b); })()`);
  await sleep(1400);
  const L1 = JSON.parse(await ev(layoutProbe));
  console.log("natural:", JSON.stringify(L1));
  rec("L1 rail is exactly 160px (natural)", L1.rail && L1.rail.w === 160, `rail=${JSON.stringify(L1.rail)}`);
  rec("L2 no dead zone right of rail (natural)", L1.gapRailToEdge !== null && L1.gapRailToEdge <= 1, `gap=${L1.gapRailToEdge}px`);
  rec("L3 chatScroll fills up to the rail", L1.chatScroll && L1.rail && Math.abs(L1.chatScroll.right - L1.rail.left) <= 1, `scroll.right=${L1.chatScroll && L1.chatScroll.right} rail.left=${L1.rail && L1.rail.left}`);
  rec("L4 messages centered in scroller", L1.centered && L1.centered.delta <= 8, JSON.stringify(L1.centered));
  await shot("fix-layout-natural");

  // ── L: fullscreen 1920 override ───────────────────────────────────────
  await send("Emulation.setDeviceMetricsOverride", { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false });
  await sleep(700);
  const L2 = JSON.parse(await ev(layoutProbe));
  console.log("1920:", JSON.stringify(L2));
  rec("L5 rail 160 + no void at 1920 (was 550px dead zone)", L2.rail && L2.rail.w === 160 && L2.gapRailToEdge <= 1, `rail=${JSON.stringify(L2.rail)} gap=${L2.gapRailToEdge}`);
  rec("L6 chat column uses the width at 1920 (scroll right == rail left)", L2.chatScroll && L2.rail && Math.abs(L2.chatScroll.right - L2.rail.left) <= 1, `scroll=${JSON.stringify(L2.chatScroll)} rail=${JSON.stringify(L2.rail)}`);
  rec("L7 messages centered at 1920", L2.centered && L2.centered.delta <= 8, JSON.stringify(L2.centered));
  await shot("fix-layout-1920");
  await send("Emulation.clearDeviceMetricsOverride", {});
  await sleep(500);

  // ── C: type multi-line composer text, screenshot + measure ───────────
  await ev(`(() => { const ta = document.querySelector('form.composer textarea'); if (!ta) return 'no'; const set = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set; set.call(ta, ''); ta.focus(); return 'ok'; })()`);
  await sleep(120);
  await send("Input.insertText", { text: "line one of the composer check\nline two should sit directly below line one\nline three" });
  await sleep(400);
  const C = JSON.parse(await ev(`(() => {
    const ta = document.querySelector('form.composer textarea');
    if (!ta) return JSON.stringify({ err: 'no textarea' });
    const r = ta.getBoundingClientRect();
    const cs = getComputedStyle(ta);
    return JSON.stringify({ taH: Math.round(r.height), taTop: Math.round(r.top), taBottom: Math.round(r.bottom),
      padTop: cs.paddingTop, padBottom: cs.paddingBottom, lineHeight: cs.lineHeight,
      valLines: ta.value.split('\\n').length, display: cs.display, vAlign: cs.verticalAlign, textAlign: cs.textAlign,
      scrollH: ta.scrollHeight, clientH: ta.clientHeight });
  })()`));
  console.log("composer:", C);
  const Cj = C;
  rec("C1 textarea hugs its 3 lines (no stretched box)", Cj.err ? false : Cj.taH >= 60 && Cj.taH <= 160, `taH=${Cj.taH} valLines=${Cj.valLines}`);
  rec("C2 text starts at top (small top padding, normal alignment)", Cj.err ? false : parseInt(Cj.padTop) <= 12 && Cj.textAlign === 'start' && Cj.vAlign === 'baseline', `padTop=${Cj.padTop} textAlign=${Cj.textAlign} vAlign=${Cj.vAlign}`);
  await shot("fix-composer");
  // clear composer
  await ev(`(() => { const ta = document.querySelector('form.composer textarea'); const set = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set; set.call(ta, ''); ta.dispatchEvent(new Event('input', { bubbles: true })); return 'cleared'; })()`);

  // ── T: thinking auto-follow with a real reasoning stream ─────────────
  await ev(`window.latex.settings.save({ provider: 'ollama', selectedModel: 'ollama/qwen3.5:0.8b', autoSelectModel: false }).then(() => true)`);
  await ev(`(() => { const b = [...document.querySelectorAll('button')].find(x => /New Chat/i.test(x.textContent || '')); if (b) b.click(); return Boolean(b); })()`);
  await sleep(900);
  await ev(`(() => { const ta = document.querySelector('form.composer textarea'); const set = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set; set.call(ta, ''); ta.focus(); return 'ok'; })()`);
  await sleep(120);
  await send("Input.insertText", { text: "Explain in full detail how JavaScript garbage collection works, thinking through every step carefully and thoroughly before you answer." });
  await sleep(250);
  for (let i = 0; i < 25; i++) { const ok = await ev(`(() => { const b = document.querySelector('.sendButton'); return Boolean(b) && !b.disabled && !document.querySelector('.stopButton'); })()`); if (ok) break; await sleep(200); }
  await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
  await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });

  let tOverflow = 0, tFollowing = 0, tSamples = 0, tShot = false, thinkTextLen = 0;
  const t0 = Date.now();
  while (Date.now() - t0 < 30000) {
    const s = JSON.parse(await ev(`(() => {
      const tc = document.querySelector('.thinkingContent');
      const busy = Boolean(document.querySelector('.stopButton'));
      if (!tc) return JSON.stringify({ tc: false, busy });
      return JSON.stringify({ tc: true, busy,
        scrollH: tc.scrollHeight, clientH: tc.clientHeight, top: tc.scrollTop,
        following: tc.scrollTop + tc.clientHeight >= tc.scrollHeight - 28,
        len: (tc.innerText || '').length });
    })()`));
    if (s.tc) {
      tSamples++;
      thinkTextLen = s.len;
      if (s.scrollH > s.clientH) { tOverflow++; if (s.following) tFollowing++; }
      if (!tShot && s.scrollH > s.clientH) { await shot("fix-thinking-live"); tShot = true; }
    }
    if (s.tc && !s.busy && Date.now() - t0 > 4000) break;
    if (!s.busy && Date.now() - t0 > 25000) break;
    await sleep(250);
  }
  // settle check: end of reasoning reachable
  const settle = JSON.parse(await ev(`(() => {
    const tc = document.querySelector('.thinkingContent');
    if (!tc) return JSON.stringify({ exists: false });
    return JSON.stringify({ exists: true, scrollH: tc.scrollHeight, clientH: tc.clientHeight,
      top: Math.round(tc.scrollTop), atEnd: tc.scrollTop + tc.clientHeight >= tc.scrollHeight - 4,
      endText: (tc.innerText || '').slice(-50) });
  })()`));
  console.log("thinking settle:", JSON.stringify(settle));
  rec("T1 reasoning overflowed the 320px box while streaming", tOverflow > 0, `overflowing samples=${tOverflow}/${tSamples} len=${thinkTextLen}`);
  rec("T2 box auto-followed to the END while streaming", tSamples > 0 && tFollowing === tOverflow, `following=${tFollowing}/${tOverflow}`);
  rec("T3 END of reasoning visible after settle", settle.exists ? settle.atEnd : false, JSON.stringify(settle));

  // ── S: Stop early -> new error wording ───────────────────────────────
  // wait for idle, then fresh turn + immediate Stop
  for (let i = 0; i < 60; i++) { const busy = await ev(`Boolean(document.querySelector('.stopButton'))`); if (!busy) break; await sleep(500); }
  await sleep(600);
  await ev(`(() => { const ta = document.querySelector('form.composer textarea'); const set = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set; set.call(ta, ''); ta.focus(); return 'ok'; })()`);
  await sleep(120);
  await send("Input.insertText", { text: "Write a very long story about a robot." });
  await sleep(250);
  for (let i = 0; i < 25; i++) { const ok = await ev(`(() => { const b = document.querySelector('.sendButton'); return Boolean(b) && !b.disabled && !document.querySelector('.stopButton'); })()`); if (ok) break; await sleep(200); }
  await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
  await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
  await sleep(1300);
  const stopped = await ev(`(() => { const b = document.querySelector('.stopButton'); if (b) { b.click(); return true; } return false; })()`);
  await sleep(1200);
  const S = JSON.parse(await ev(`(() => {
    const el = document.querySelector('.errorMessage');
    const txt = el ? (el.innerText || '') : '';
    return JSON.stringify({ stopped, msg: txt.slice(0, 160), busy: Boolean(document.querySelector('.stopButton')) });
  })()`));
  console.log("stop error:", JSON.stringify(S));
  const okWording = !S.msg || /stopped before|timed out|did not respond/i.test(S.msg);
  rec("S1 Stop leaves composer usable + honest wording", S.busy === false && okWording, JSON.stringify(S));
  rec("S2 no false 'can\\'t respond' / bare-abort text", S.msg ? !/This operation was aborted$/i.test(S.msg.trim()) && !/can'?t give/i.test(S.msg) : true, `msg="${S.msg}"`);

  rec("No renderer exceptions", exceptions.length === 0, `exceptions=${exceptions.length}${exceptions.length ? " :: " + exceptions[0] : ""}`);
} finally {
  await ev(`window.latex.settings.save(${JSON.stringify({ provider: O.provider, selectedModel: O.model, autoSelectModel: O.auto })}).then(s => s.provider + '/' + s.selectedModel)`).then((r) => console.log("restored:", JSON.stringify(r))).catch(() => console.log("restore failed"));
  await send("Emulation.clearDeviceMetricsOverride");
}

const pass = results.filter((r) => r.pass).length;
console.log(`\n==== ${pass}/${results.length} PASS ====`);
process.exit(pass === results.length ? 0 : 1);
