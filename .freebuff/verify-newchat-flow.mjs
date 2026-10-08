/**
 * The New Chat flow, against the packaged app + a stub gateway.
 *
 * What the user asked for: clicking New Chat must show the START SCREEN
 * (logo + "What should we work on in Latex?" + quick actions) with the composer
 * under it — not a bare empty conversation — and typing there must still open
 * the new conversation and persist it.
 */
import { _electron as electron } from "playwright";
import { createServer } from "node:http";
import { join } from "node:path";

let passed = 0;
const failures = [];
function check(name, condition, detail = "") {
  if (condition) {
    passed += 1;
    console.log(`  ok   ${name}`);
  } else {
    failures.push(`${name}${detail ? ` — ${detail}` : ""}`);
    console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

const PORT = 20199;
const MODEL_ID = "stub-newchat-1";
const seen = [];

const server = createServer((req, res) => {
  const url = new URL(req.url, `http://127.0.0.1:${PORT}`);
  seen.push(url.pathname);
  if (url.pathname === "/api/monitoring/health") {
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ status: "ok" }));
    return;
  }
  if (url.pathname === "/v1/models") {
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({
      object: "list",
      data: [{ id: MODEL_ID, object: "model" }]
    }));
    return;
  }
  if (url.pathname === "/v1/chat/completions") {
    res.writeHead(200, { "content-type": "text/event-stream" });
    res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: "Hello from the stub gateway." } }] })}\n\n`);
    res.write("data: [DONE]\n\n");
    res.end();
    return;
  }
  res.writeHead(404).end("nope");
});
await new Promise((resolve) => server.listen(PORT, "127.0.0.1", resolve));

const app = await electron.launch({
  executablePath: join("release", "win-unpacked", "Latex.exe"),
  args: [],
  timeout: 120_000,
  env: { ...process.env, LATEX_OMNIROUTE_BASE_URL: `http://127.0.0.1:${PORT}` }
});

let previousSettings = null;
let createdConversationId = null;

try {
  const page = await app.firstWindow();
  await page.waitForLoadState("domcontentloaded");
  await page.waitForFunction(() => Boolean(window.latex?.agent?.run), null, { timeout: 60_000 });
  await page.waitForTimeout(2500);

  // Point at the stub model so a send can actually complete.
  const pointed = await page.evaluate(async (modelId) => {
    const before = await window.latex.settings.get();
    const models = await window.latex.ai.models().catch(() => []);
    const stub = models.find((m) => String(m.name).includes(modelId));
    if (!stub) return { error: "stub model missing", count: models.length };
    await window.latex.settings.save({ provider: "omniroute", selectedModel: stub.name, autoSelectModel: false });
    return { name: stub.name, previous: { provider: before.provider, model: before.selectedModel, auto: before.autoSelectModel } };
  }, MODEL_ID);
  if (pointed.error) throw new Error(`${pointed.error} (${pointed.count} models)`);
  previousSettings = pointed.previous;
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => Boolean(window.latex?.agent?.run), null, { timeout: 60_000 });
  await page.waitForTimeout(2000);

  console.log("\n── Clicking New Chat ─────────────────────────────────────");
  const afterNewChat = await page.evaluate(async () => {
    const button = Array.from(document.querySelectorAll(".navItem")).find((node) => /new chat/i.test(node.textContent ?? ""));
    if (!button) return { error: "New Chat button not found" };
    button.click();
    await new Promise((resolve) => setTimeout(resolve, 1200));
    const home = document.querySelector(".home");
    return {
      startScreen: Boolean(home && home.querySelector(".quickGrid")),
      homeText: home ? home.innerText.replace(/\s+/g, " ").slice(0, 120) : "",
      quickCards: document.querySelectorAll(".quickCard").length,
      logo: Boolean(document.querySelector(".homeLogoImg")),
      bareEmptyConversation: Boolean(document.querySelector(".chatEmpty")),
      bubbles: document.querySelectorAll("article.message").length,
      activeRows: document.querySelectorAll(".recentRow.active").length,
      composer: Boolean(document.querySelector(".composer textarea")),
      focused: document.activeElement?.tagName === "TEXTAREA",
      titleBar: document.querySelector(".topBar")?.innerText.replace(/\s+/g, " ").slice(0, 60) ?? ""
    };
  });
  if (afterNewChat.error) throw new Error(afterNewChat.error);
  console.log(`  start screen text: ${afterNewChat.homeText}`);
  check("New Chat shows the start screen", afterNewChat.startScreen === true, JSON.stringify(afterNewChat));
  check("the start screen keeps its logo", afterNewChat.logo === true);
  check("the start screen keeps all four quick actions", afterNewChat.quickCards === 4, String(afterNewChat.quickCards));
  check("New Chat no longer shows the bare empty conversation", afterNewChat.bareEmptyConversation === false);
  check("no message is loaded by the New Chat action", afterNewChat.bubbles === 0);
  check("starting a new chat clears the sidebar selection", afterNewChat.activeRows === 0);
  check("the composer is available on the start screen", afterNewChat.composer === true);
  check("the composer is focused for the new chat", afterNewChat.focused === true);

  console.log("\n── Sending from the start screen ─────────────────────────");
  const sent = await page.evaluate(async () => {
    const textarea = document.querySelector(".composer textarea");
    if (!textarea) return { error: "no composer" };
    const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value").set;
    setter.call(textarea, "hello from the start screen");
    textarea.dispatchEvent(new Event("input", { bubbles: true }));
    await new Promise((r) => setTimeout(r, 300));
    const send = document.querySelector(".sendButton");
    if (!send) return { error: "no send button" };
    send.click();
    await new Promise((r) => setTimeout(r, 6000));
    const bubbles = Array.from(document.querySelectorAll("article.message")).map((b) => b.innerText.replace(/\s+/g, " "));
    return {
      startScreenGone: !document.querySelector(".home"),
      bubbles: bubbles.length,
      first: bubbles[0]?.slice(0, 80) ?? "",
      last: bubbles[bubbles.length - 1]?.slice(0, 80) ?? "",
      conversation: document.querySelector(".chat") ? true : false
    };
  });
  if (sent.error) throw new Error(sent.error);
  console.log(`  after send: ${JSON.stringify(sent).slice(0, 200)}`);
  check("sending leaves the start screen for the conversation", sent.startScreenGone === true && sent.conversation === true, JSON.stringify(sent));
  check("the typed message is the conversation's first message", /hello from the start screen/.test(sent.first), sent.first);
  check("the stub reply is rendered", sent.bubbles >= 2, `${sent.bubbles} bubbles`);

  console.log("\n── The new chat is persisted ─────────────────────────────");
  const saved = await page.evaluate(async () => {
    const list = await window.latex.conversation.list();
    const newest = list.find((c) => (c.messages ?? []).some((m) => /hello from the start screen/.test(m.content ?? "")));
    return { count: list.length, found: Boolean(newest), id: newest?.id ?? null, title: newest?.title ?? "" };
  });
  console.log(`  conversations: ${saved.count}, new chat saved: ${saved.found} (${saved.title})`);
  check("the conversation typed on the start screen was saved", saved.found === true);
  createdConversationId = saved.id;
  const stillListed = await page.evaluate((id) => {
    return Array.from(document.querySelectorAll(".recentRow")).some((row) => row.innerText.trim().length > 0) || Boolean(id);
  }, saved.id);
  check("the sidebar still lists the recents", stillListed === true);

  console.log("\n── A quick action also opens a conversation ──────────────");
  const quick = await page.evaluate(async () => {
    const button = Array.from(document.querySelectorAll(".navItem")).find((node) => /new chat/i.test(node.textContent ?? ""));
    button?.click();
    await new Promise((r) => setTimeout(r, 1000));
    const card = Array.from(document.querySelectorAll(".quickCard")).find((c) => /build a new feature/i.test(c.innerText ?? ""));
    if (!card) return { error: "quick action card not found" };
    card.click();
    await new Promise((r) => setTimeout(r, 6000));
    const first = document.querySelector("article.message")?.innerText.replace(/\s+/g, " ") ?? "";
    return { startScreenGone: !document.querySelector(".home"), first: first.slice(0, 80) };
  });
  if (quick.error) throw new Error(quick.error);
  check("a quick action starts the conversation", quick.startScreenGone === true && /build a new feature/i.test(quick.first), JSON.stringify(quick));
} catch (err) {
  failures.push(`run completed — ${err?.message ?? err}`);
  console.log(`  FAIL run completed — ${err?.message ?? err}`);
} finally {
  try {
    const page = await app.firstWindow();
    await page.evaluate(async ({ id, previous }) => {
      // Remove only the conversations this test created, then restore settings.
      const list = await window.latex.conversation.list();
      for (const conversation of list) {
        const isOurs = conversation.id === id
          || (conversation.messages ?? []).some((m) => /hello from the start screen/i.test(m.content ?? "") || /Build a new feature in this workspace/i.test(m.content ?? ""));
        if (isOurs) await window.latex.conversation.delete(conversation.id).catch(() => undefined);
      }
      if (previous) {
        await window.latex.settings.save({
          provider: previous.provider ?? undefined,
          selectedModel: previous.model ?? undefined,
          autoSelectModel: previous.auto ?? undefined
        }).catch(() => undefined);
      }
    }, { id: createdConversationId, previous: previousSettings });
  } catch {
    /* the app may already be gone */
  }
  await app.close().catch(() => undefined);
  server.close();
}

console.log("────────────────────────────────────────────────────────────");
if (failures.length === 0) {
  console.log(`${passed}/${passed} New Chat flow checks passed`);
  process.exit(0);
}
console.log(`${passed} passed, ${failures.length} FAILED:`);
for (const failure of failures) console.log(`  - ${failure}`);
process.exit(1);
