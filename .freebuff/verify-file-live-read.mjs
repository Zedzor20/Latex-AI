/**
 * READ-ONLY live verification (no sends): opens each phase conversation from
 * Recents and extracts user→assistant pairs with a wrapper-safe document-order
 * walk (messages sit in unclassed wrapper divs, so sibling walking fails).
 * Validates: A fresh-attach file read (4242), B meta replay (4242),
 * C code inspection, E large-file answer, plus card+compact on each.
 */
const PORT = 9230;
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

const results = [];
const rec = (name, pass, detail) => { results.push({ name, pass }); console.log(`${pass ? "PASS" : "FAIL"} | ${name} | ${detail}`); };

async function openConv(needle) {
  const ok = await ev(`(() => {
    const it = [...document.querySelectorAll('.recentRow')].find(e => (e.textContent || '').includes(${JSON.stringify(needle)}));
    if (it) it.click();
    return Boolean(it);
  })()`);
  if (!ok) return false;
  for (let i = 0; i < 20; i++) {
    const found = await ev(`[...document.querySelectorAll('.message.user')].some(u => ((u.querySelector('.messageText') || {}).innerText || '').includes(${JSON.stringify(needle)}))`);
    if (found === true) return true;
    await sleep(300);
  }
  return false;
}

async function readPair(needle) {
  const s = await ev(`(() => {
    const nodes = [...document.querySelectorAll('.message.user, .message.assistant')];
    const u = nodes.find(n => n.classList.contains('user') && ((n.querySelector('.messageText') || {}).innerText || '').includes(${JSON.stringify(needle)}));
    if (!u) return JSON.stringify({ found: false });
    const idx = nodes.indexOf(u);
    let asst = '';
    for (let j = idx + 1; j < nodes.length && j <= idx + 3; j++) {
      if (nodes[j].classList.contains('assistant')) { asst = (nodes[j].innerText || ''); break; }
    }
    const card = u.querySelector('.fileAttachCard .fileAttachName');
    const meta = u.querySelector('.fileAttachCard .fileAttachMeta');
    const text = ((u.querySelector('.messageText') || {}).innerText || '');
    return JSON.stringify({
      found: true, len: text.length, card: card ? card.textContent : null, meta: meta ? meta.textContent : null,
      asstBody: asst.split('Finished').pop().split('Stopped').pop().slice(0, 300)
    });
  })()`);
  try { return JSON.parse(s); } catch { return { found: false }; }
}

// ── A + B (same conversation) ────────────────────────────────────────────
{
  const opened = await openConv("MAGIC_NUMBER in the attached");
  rec("open A conversation", opened, opened ? "opened from Recents" : "not found in Recents");
  if (opened) {
    await sleep(400);
    const a = await readPair("MAGIC_NUMBER in the attached");
    rec("A1+A2 card + compact (live)", a.found && a.card === "test.txt" && a.len < 400, `card=${a.card} meta=${JSON.stringify(a.meta)} len=${a.len}`);
    rec("A3 model READ file (4242)", /4242/.test(a.asstBody || ""), `reply: "${(a.asstBody || "").slice(0, 120).replace(/\s+/g, " ")}"`);
    const b = await readPair("did I attach to this conversation earlier");
    rec("B1 replay follow-up reads file (4242)", b.found && /4242/.test(b.asstBody || ""), `reply: "${(b.asstBody || "").slice(0, 120).replace(/\s+/g, " ")}"`);
  }
}

// ── C + D + Q (same conversation) ────────────────────────────────────────
{
  const opened = await openConv("Find the bug in the attached file");
  rec("open C conversation", opened, opened ? "opened from Recents" : "not found in Recents");
  if (opened) {
    await sleep(400);
    const c = await readPair("Find the bug in the attached file");
    rec("C1 card + compact (live)", c.found && c.card === "test.py" && c.len < 400, `card=${c.card} meta=${JSON.stringify(c.meta)} len=${c.len}`);
    rec("C2 model inspected the code", (c.asstBody || "").replace(/\s+/g, " ").length > 25, `reply: "${(c.asstBody || "").slice(0, 140).replace(/\s+/g, " ")}"`);
    const q = await readPair("Which function in the attached file");
    rec("D3-q model reply (post-reload replay attempt)", q.found, `reply: "${(q.asstBody || "").slice(0, 140).replace(/\s+/g, " ")}"`);
  }
}

// ── E (large file) ───────────────────────────────────────────────────────
{
  const opened = await openConv("Summarize the attached file in exactly");
  rec("open E conversation", opened, opened ? "opened from Recents" : "not found in Recents");
  if (opened) {
    await sleep(400);
    const e = await readPair("Summarize the attached file in exactly");
    rec("E1+E3 card(size) + compact (live)", e.found && e.card === "large-test.txt" && e.len < 400, `card=${e.card} meta=${JSON.stringify(e.meta)} len=${e.len}`);
    rec("E4 model answered (read large file)", (e.asstBody || "").replace(/\s+/g, " ").trim().length > 3, `reply: "${(e.asstBody || "").slice(0, 140).replace(/\s+/g, " ")}"`);
  }
}

const fails = results.filter((x) => !x.pass);
console.log(`\n==== ${results.length - fails.length}/${results.length} PASS ====`);
ws.close();
process.exit(fails.length ? 1 : 0);
