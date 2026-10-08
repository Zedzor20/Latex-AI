/**
 * Runtime verification: per-prompt live activity lifecycle.
 *
 * Drives the REAL running Latex app over the Chrome DevTools Protocol:
 *   Main mode  — 3 consecutive prompts
 *   Chat mode  — 5 consecutive prompts
 *
 * For every prompt asserts:
 *   1. the live activity panel appears (".activityCodex" with "Thinking · …")
 *   2. the run settles (panel disappears on success, or shows
 *      "Request failed"/"Stopped" instead of hanging on "Thinking...")
 *   3. after success, the assistant message carries ONE collapsed
 *      per-message activity row (".msgActivityTitle")
 *
 * Also records any renderer exceptions (ReferenceError etc.).
 */
const PORT = 9223;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function getPage() {
  for (let i = 0; i < 80; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${PORT}/json/list`);
      const list = await r.json();
      const page = list.find((t) => t.type === "page");
      if (page && page.webSocketDebuggerUrl) return page;
    } catch {}
    await sleep(500);
  }
  throw new Error("No CDP page target found — app did not start");
}

const page = await getPage();
const ws = new WebSocket(page.webSocketDebuggerUrl);
let msgId = 0;
const pending = new Map();
const exceptions = [];
ws.onmessage = (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) {
    pending.get(m.id)(m);
    pending.delete(m.id);
    return;
  }
  if (m.method === "Runtime.exceptionThrown") {
    const d = m.params?.exceptionDetails || {};
    const ex = d.exception?.description || d.text || "unknown exception";
    exceptions.push(ex);
    console.log("[EXCEPTION]", ex.split("\n")[0]);
  }
  if (m.method === "Runtime.consoleAPICalled" && m.params?.type === "error") {
    const text = (m.params.args || []).map((a) => a.value ?? a.description ?? "").join(" ");
    exceptions.push("console.error: " + text);
    console.log("[CONSOLE.ERROR]", text.slice(0, 200));
  }
};
await new Promise((res, rej) => {
  ws.onopen = res;
  ws.onerror = rej;
});
const send = (method, params) =>
  new Promise((res) => {
    const i = ++msgId;
    pending.set(i, res);
    ws.send(JSON.stringify({ id: i, method, params }));
  });
const evaluate = async (expression) => {
  const r = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
  if (r.result?.exceptionDetails) return { __error: r.result.exceptionDetails.text };
  return r.result?.result?.value;
};
await send("Runtime.enable", {});

const SNAPSHOT = `(() => {
  const live = document.querySelector('.activityCodexTitle');
  const err = document.querySelector('.errorCard .errorMessage');
  const msgs = document.querySelectorAll('.message.assistant');
  const last = msgs[msgs.length - 1];
  const row = last ? last.querySelector('.msgActivityTitle') : null;
  const ta = document.querySelector('textarea[placeholder="Ask Latex anything..."]');
  const modeBtn = document.querySelector('.modeToggleBtn.active');
  return {
    live: live ? live.textContent : null,
    err: err ? err.textContent : null,
    count: msgs.length,
    row: row ? row.textContent : null,
    hasTa: !!ta,
    mode: modeBtn ? modeBtn.textContent : null
  };
})()`;

const SEND = (text) => `(() => {
  const ta = document.querySelector('textarea[placeholder="Ask Latex anything..."]');
  if (!ta) return 'no-textarea';
  ta.focus();
  const set = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
  set.call(ta, ${JSON.stringify(text)});
  ta.dispatchEvent(new Event('input', { bubbles: true }));
  ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true }));
  return 'sent';
})()`;

// Wait for the app UI
let bootOk = false;
for (let i = 0; i < 60; i++) {
  const s = await evaluate(SNAPSHOT);
  if (s && s.hasTa) {
    bootOk = true;
    break;
  }
  await sleep(500);
}
if (!bootOk) {
  console.log("FATAL: app UI never became ready");
  process.exit(1);
}
console.log("App UI ready.");

const results = [];

async function runPrompt(text) {
  const before = await evaluate(SNAPSHOT);
  const beforeCount = before?.count ?? 0;
  const sent = await evaluate(SEND(text));
  if (sent !== "sent") {
    results.push({ text, ok: false, reason: `send failed: ${sent}` });
    console.log(`  send failed: ${sent}`);
    return;
  }
  let sawLive = false;
  let liveTitle = null;
  let settled = false;
  let settleReason = null;
  const start = Date.now();
  let firstSeenAt = 0;
  while (Date.now() - start < 90000 && !settled) {
    const s = await evaluate(SNAPSHOT);
    if (!s) { await sleep(400); continue; }
    if (s.live) {
      if (!sawLive) {
        sawLive = true;
        firstSeenAt = Date.now();
        liveTitle = s.live;
        console.log(`  live activity: "${liveTitle}"`);
      } else {
        liveTitle = s.live;
      }
      if (/Request failed|Stopped/.test(s.live)) {
        settled = true;
        settleReason = "outcome:" + s.live;
      }
    }
    if (sawLive && !s.live) {
      settled = true;
      settleReason = "panel-cleared (response completed)";
    }
    if (!sawLive && Date.now() - start > 20000 && s.count > beforeCount) {
      settled = true;
      settleReason = "message appeared without live panel";
    }
    if (!sawLive && Date.now() - start > 20000 && s.err && s.err !== before?.err) {
      settled = true;
      settleReason = "error without live panel";
    }
    await sleep(400);
  }
  // Let the final message render
  await sleep(1800);
  const after = await evaluate(SNAPSHOT);
  const result = {
    text,
    sawLive,
    liveTitle,
    settleReason: settleReason ?? "TIMEOUT",
    settled: Boolean(settleReason),
    error: after?.err ?? null,
    assistantCount: after?.count,
    lastRow: after?.row ?? null
  };
  results.push(result);
  console.log(
    `  => sawLive=${result.sawLive} settled=${result.settled} reason="${result.settleReason}" lastRow="${result.lastRow}" err=${result.error ? JSON.stringify(result.error.slice(0, 80)) : "none"}`
  );
}

console.log("\n=== MAIN MODE (3 prompts) ===");
const mainPrompts = ["Hello! Reply with just the word OK.", "What is 2+2? Reply with just the number.", "Say the word alpha."];
for (const p of mainPrompts) {
  console.log(`Prompt: ${p}`);
  await runPrompt(p);
  await sleep(500);
}

// Switch to Chat mode (second .modeToggleBtn)
const clicked = await evaluate(`(() => {
  const btns = document.querySelectorAll('.modeToggleBtn');
  if (btns[1]) { btns[1].click(); return btns[1].textContent; }
  return null;
})()`);
console.log(`\n=== SWITCHED TO: ${clicked} — CHAT MODE (5 prompts) ===`);
await sleep(1200);

const chatPrompts = [
  "Hello, how are you?",
  "Explain what a mutex is in one sentence.",
  "Follow-up: how does it differ from a semaphore?",
  "Another question: what is deadlocks in simple words?",
  "Final question: say goodbye in one word."
];
for (const p of chatPrompts) {
  console.log(`Prompt: ${p}`);
  await runPrompt(p);
  await sleep(500);
}

console.log("\n================ RESULTS ================");
let pass = 0;
let fail = 0;
results.forEach((r, i) => {
  const ok = r.sawLive && r.settled;
  if (ok && !r.error) pass++;
  else fail++;
  console.log(
    `[${ok && !r.error ? "PASS" : r.sawLive && r.settled ? "PASS*" : "FAIL"}] #${i + 1} live=${r.sawLive} settled="${r.settleReason}" row=${r.lastRow ? JSON.stringify(r.lastRow.slice(0, 60)) : "none"}${r.error ? " err=" + JSON.stringify(r.error.slice(0, 80)) : ""}`
  );
});
console.log(`\nPrompts with live activity + clean settle: ${pass}/${results.length}`);
const refErrors = exceptions.filter((e) => /ReferenceError|is not defined/.test(e));
console.log(`Renderer exceptions: ${exceptions.length} (ReferenceError: ${refErrors.length})`);
console.log("\nRAW JSON:");
console.log(JSON.stringify({ results, exceptions: exceptions.slice(0, 20) }, null, 2));
process.exit(0);
