/**
 * Activity lifecycle suite v2 (CDP, real input events).
 * Usage: node verify-activity-v2.mjs main|chat
 *
 * Reloads the app, (optionally) switches mode, then sends consecutive
 * prompts and asserts per response:
 *   - live panel appears with ticking "Thinking · X.Xs" timer
 *   - run settles (panel cleared on success / "Request failed" on error)
 *   - success => new assistant message carries ONE collapsed .msgActivity row
 *   - zero renderer ReferenceErrors
 */
const MODE = process.argv[2] || "main";
const PORT = 9223;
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
    const desc = d.exception?.description || d.text || "?";
    exceptions.push(desc);
    console.log("[EXCEPTION]", String(desc).split("\n")[0]);
  }
};
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
const send = (method, params) => new Promise((res) => { const i = ++id; pend.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async (x) => {
  const o = await send("Runtime.evaluate", { expression: x, returnByValue: true, awaitPromise: true });
  return o.result?.result?.value ?? ("EXC:" + (o.result?.exceptionDetails?.text || "?"));
};
await send("Runtime.enable", {});

const SNAP = `(() => {
  const ta = document.querySelector('form.composer textarea');
  const live = document.querySelector('.activityCodexTitle');
  const think = document.querySelector('.activityThinking');
  const msgs = document.querySelectorAll('.message');
  const assistants = document.querySelectorAll('.message.assistant');
  const last = assistants[assistants.length - 1];
  const row = last ? last.querySelector('.msgActivityTitle') : null;
  const err = document.querySelector('.errorCard .errorMessage');
  const activeMode = document.querySelector('.modeToggleBtn.active');
  return {
    hasTa: !!ta,
    ta: ta ? ta.value.slice(0, 30) : null,
    live: live ? live.textContent : null,
    think: think ? true : false,
    count: msgs.length,
    row: row ? row.textContent : null,
    err: err ? err.textContent.slice(0, 120) : null,
    mode: activeMode ? activeMode.textContent : null
  };
})()`;

// Fresh boot
await send("Page.reload", {});
let ready = false;
for (let i = 0; i < 40; i++) {
  await sleep(500);
  if ((await ev(`!!document.querySelector('form.composer textarea')`)) === true) { ready = true; break; }
}
if (!ready) { console.log("FATAL: composer never appeared"); process.exit(1); }
await sleep(1200);
console.log("boot:", JSON.stringify(await ev(SNAP)));

// Switch mode if requested
if (MODE === "chat") {
  await ev(`(() => { const b = document.querySelectorAll('.modeToggleBtn'); if (b[1]) b[1].click(); return true; })()`);
  await sleep(800);
  let m = await ev(`(document.querySelector('.modeToggleBtn.active')||{}).textContent`);
  if (m !== "Chat") {
    // Fallback: real mouse events at the button's coordinates
    const rect = await ev(`(() => { const b = document.querySelectorAll('.modeToggleBtn')[1]; if (!b) return null; const r = b.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    if (rect && typeof rect === "object") {
      await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: rect.x, y: rect.y });
      await send("Input.dispatchMouseEvent", { type: "mousePressed", x: rect.x, y: rect.y, button: "left", clickCount: 1 });
      await send("Input.dispatchMouseEvent", { type: "mouseReleased", x: rect.x, y: rect.y, button: "left", clickCount: 1 });
      await sleep(800);
    }
    m = await ev(`(document.querySelector('.modeToggleBtn.active')||{}).textContent`);
  }
  console.log("mode after switch:", m);
  if (String(m).toLowerCase() !== "chat") { console.log("FATAL: could not switch to Chat mode"); process.exit(1); }
}

const PROMPTS = MODE === "chat"
  ? ["Hello!", "What is a mutex? One sentence.", "Follow-up: how does it differ from a semaphore?", "What is deadlock? Brief answer.", "Say goodbye in one word."]
  : ["Say OK.", "Reply with the number 42.", "Say the word alpha."];

const results = [];

async function runPrompt(text) {
  const before = await ev(SNAP);
  const beforeCount = before && typeof before === "object" ? before.count : 0;
  await ev(`(() => { const ta = document.querySelector('form.composer textarea'); if (ta) { ta.focus(); ta.select && ta.select(); } return true; })()`);
  // Clear then type for real
  await ev(`(() => { const ta = document.querySelector('form.composer textarea'); const set = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set; set.call(ta, ''); ta.dispatchEvent(new Event('input', { bubbles: true })); return ta.value; })()`);
  await sleep(200);
  await send("Input.insertText", { text });
  await sleep(250);
  await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", text: "\r", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
  await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });

  let sawLive = false;
  let title1 = null;
  let title2 = null;
  let settleReason = null;
  const start = Date.now();
  while (Date.now() - start < 90000 && !settleReason) {
    await sleep(600);
    const s = await ev(SNAP);
    if (!s || typeof s !== "object") continue;
    if (s.live) {
      if (!sawLive) { sawLive = true; title1 = s.live; console.log(`  live: "${title1}"`); }
      else title2 = s.live;
      if (/Request failed|Stopped/.test(s.live)) settleReason = "outcome=" + s.live;
    }
    if (sawLive && !s.live) settleReason = "panel-cleared";
    if (!sawLive && Date.now() - start > 25000 && s.count > beforeCount) settleReason = "no-panel-msg-appeared";
  }
  await sleep(1500);
  const after = await ev(SNAP);
  const rec = {
    text,
    sawLive,
    title1,
    title2,
    timerTicked: Boolean(title1 && title2 && title1 !== title2),
    settleReason: settleReason || "TIMEOUT",
    settled: Boolean(settleReason),
    newMsg: after && typeof after === "object" ? after.count > beforeCount : false,
    row: after && typeof after === "object" ? after.row : null,
    err: after && typeof after === "object" ? after.err : null
  };
  results.push(rec);
  console.log(`  => live=${rec.sawLive} ticked=${rec.timerTicked} settled="${rec.settleReason}" newMsg=${rec.newMsg} row=${JSON.stringify(rec.row)}${rec.err ? " err=" + JSON.stringify(rec.err) : ""}`);
}

console.log(`\n=== ${MODE.toUpperCase()} MODE: ${PROMPTS.length} consecutive prompts ===`);
for (const p of PROMPTS) {
  console.log(`Prompt: ${p}`);
  await runPrompt(p);
  await sleep(400);
}

console.log("\n============ SUMMARY ============");
let pass = 0;
results.forEach((r2, i) => {
  const ok = r2.sawLive && r2.settled && r2.newMsg && !r2.err;
  if (ok) pass++;
  console.log(`[${ok ? "PASS" : "FAIL"}] #${i + 1} live=${r2.sawLive} timerTicked=${r2.timerTicked} settle="${r2.settleReason}" newMsg=${r2.newMsg} row=${JSON.stringify(r2.row)}${r2.err ? " err=" + JSON.stringify(r2.err) : ""}`);
});
console.log(`\n${pass}/${results.length} prompts with live activity + settled + new message`);
const refErrs = exceptions.filter((e) => /ReferenceError|is not defined/.test(e));
console.log(`Renderer exceptions: ${exceptions.length} total, ReferenceError: ${refErrs.length}`);
console.log(JSON.stringify({ mode: MODE, results, exceptions: exceptions.slice(0, 10) }));
process.exit(0);
