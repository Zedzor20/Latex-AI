/**
 * End-to-end agent verification inside a real Electron main process.
 *
 * Drives the REAL dist/main/agent.js loop with a mocked GeminiProvider that
 * issues scripted tool calls, and asserts that:
 *   - the agent pauses for approval and only executes after it,
 *   - files are really created/edited/renamed/deleted on disk and verified,
 *   - rejected operations never touch the disk,
 *   - outside-workspace paths are blocked,
 *   - the tool result fed back to the model contains success/verified.
 *
 * Run: npx electron .freebuff/verify-agent-electron.cjs
 */
const { app } = require("electron");
const path = require("node:path");
const os = require("node:os");
const fs = require("node:fs");
const assert = require("node:assert/strict");
const { pathToFileURL } = require("node:url");

const ROOT = path.resolve(__dirname, "..");
const importDist = (p) => import(pathToFileURL(path.join(ROOT, p)).href);

app.whenReady().then(async () => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), "latex-agent-store-"));
  app.setPath("userData", userData);

  let passed = 0;
  let failed = 0;
  const check = (name, fn) =>
    Promise.resolve()
      .then(fn)
      .then(() => { passed++; console.log(`  ✓ ${name}`); })
      .catch((err) => { failed++; console.error(`  ✕ ${name}\n    ${err.message}`); });

  try {
    const { AppStore } = await importDist("dist/main/store.js");
    const { Agent, resolvePendingApproval } = await importDist("dist/main/agent.js");
    const { GeminiProvider } = await importDist("dist/main/geminiProvider.js");

    const store = new AppStore();
    store.setApiKey("test-key-123456");
    store.setSettings({
      provider: "gemini",
      selectedModel: "models/gemini-2.5-flash",
      approvalMode: "always",
      terminalApprovalMode: "always",
      temperature: 0.4,
      maxOutputTokens: 2048,
      theme: "dark",
      shell: "powershell"
    });

    const fc = (name, args) => ({ type: "functionCall", name, args });
    const text = (content) => ({ type: "text", text: content });
    const allCaptured = (captured) => captured.join("\n");

    function makeWindow(onEvent) {
      return { webContents: { send: (channel, payload) => { if (channel === "agent:event") onEvent(payload); } } };
    }

    function makeWorkspace() {
      const wsPath = fs.mkdtempSync(path.join(os.tmpdir(), "latex-agent-ws-"));
      return { id: "ws_test", name: "agent-ws", path: wsPath, trusted: false, lastOpenedAt: Date.now() };
    }

    async function runScenario(script, workspace, opts = {}) {
      const events = [];
      const captured = [];
      const window = makeWindow((event) => {
        events.push(event);
        if (event.type === "approval") {
          const approved = opts.resolveFn ? opts.resolveFn(event.payload) : true;
          setTimeout(() => resolvePendingApproval(event.payload.requestId, approved), 0);
        }
      });
      const agent = new Agent(store, window);
      const conversation = {
        id: "conv_test",
        title: "test",
        messages: [{ id: "m1", role: "user", content: "Run the scripted task.", createdAt: Date.now() }],
        createdAt: Date.now(),
        updatedAt: Date.now()
      };
      GeminiProvider.prototype.generate = async function* (input) {
        captured.push(JSON.stringify(input.messages));
        const step = script.shift();
        if (step === undefined) return;
        yield step;
      };
      const saved = await agent.run(conversation, workspace);
      return { saved, events, captured };
    }

    // ---- Scenario 1: approved write actually lands on disk and is verified ----
    await check("approve write_file → file really created + verified result to model", async () => {
      const ws = makeWorkspace();
      const { saved, events, captured } = await runScenario(
        [fc("write_file", { relativePath: "a.txt", content: "AAA" }), text("Created a.txt.")],
        ws
      );

      const filePath = path.join(ws.path, "a.txt");
      assert.equal(fs.existsSync(filePath), true, "a.txt missing on disk");
      assert.equal(fs.readFileSync(filePath, "utf8"), "AAA");
      const approvalEvents = events.filter((e) => e.type === "approval");
      assert.equal(approvalEvents.length, 1, "expected exactly one approval");
      const lastMessage = saved.messages[saved.messages.length - 1].content;
      assert.ok(typeof lastMessage === "string" && lastMessage.includes("Created a.txt"), `model text missing: ${lastMessage}`);
      const toolResult = allCaptured(captured);
      // The tool result text is JSON-embedded in a message, so inner quotes are
      // escaped; assert on the unescaped tokens.
      assert.ok(toolResult.includes("success") && toolResult.includes("verified"), "tool result missing success/verified: " + toolResult.slice(0, 300));
    });

    // ---- Scenario 2: rejected write never touches the disk ----
    await check("reject write_file → file NOT created, model told it was cancelled", async () => {
      const ws = makeWorkspace();
      const { events, captured } = await runScenario(
        [fc("write_file", { relativePath: "secret.txt", content: "nope" })],
        ws,
        { resolveFn: () => false }
      );
      assert.equal(fs.existsSync(path.join(ws.path, "secret.txt")), false, "file must not exist");
      const toolResult = allCaptured(captured);
      assert.ok(toolResult.includes("cancelled"), "model not told the operation was cancelled");
      assert.equal(events.filter((e) => e.type === "approval").length, 1);
    });

    // ---- Scenario 3: full lifecycle (write → edit → rename → command) ----
    await check("lifecycle: write→edit→rename→run_command all verified on disk", async () => {
      const ws = makeWorkspace();
      const { events, captured } = await runScenario([
        fc("write_file", { relativePath: "b.txt", content: "one" }),
        fc("edit_file", { relativePath: "b.txt", oldText: "one", newText: "two" }),
        fc("rename_file", { from: "b.txt", to: "c.txt" }),
        fc("run_command", { command: "node -v" }),
        text("Done.")
      ], ws);
      assert.equal(fs.existsSync(path.join(ws.path, "b.txt")), false, "b.txt should be gone after rename");
      assert.equal(fs.existsSync(path.join(ws.path, "c.txt")), true, "c.txt missing");
      assert.equal(fs.readFileSync(path.join(ws.path, "c.txt"), "utf8"), "two");
      const approvals = events.filter((e) => e.type === "approval");
      assert.equal(approvals.length, 4, `expected 4 approvals, got ${approvals.length}`);
      assert.ok(allCaptured(captured).includes("exitCode"), "command result missing exitCode");
    });

    // ---- Scenario 4: outside-workspace path is blocked ----
    await check("outside-workspace write is blocked, nothing escapes", async () => {
      const ws = makeWorkspace();
      const parent = path.dirname(ws.path);
      const { captured } = await runScenario([
        fc("write_file", { relativePath: "../../evil.txt", content: "evil" }),
        text("I give up.")
      ], ws);
      assert.equal(fs.existsSync(path.join(parent, "evil.txt")), false, "evil.txt must not exist outside workspace");
      assert.ok(allCaptured(captured).includes("error"), "model not told about the blocked path");
    });

    // ---- Scenario 5: no workspace → tools refused ----
    await check("tool call without workspace returns a clear error", async () => {
      const { captured } = await runScenario([
        fc("read_file", { relativePath: "package.json" }),
        text("I can't.")
      ], undefined);
      assert.ok(allCaptured(captured).includes("requires an approved workspace"), "missing workspace error");
    });

    // ---- Scenario 6: EXACT user scenario — "Create a file named test.txt", then "write hello in it" ----
    await check("user scenario: create test.txt then write hello in it (two runs, real disk)", async () => {
      const ws = makeWorkspace();
      const events = [];
      const window = makeWindow((event) => {
        events.push(event);
        if (event.type === "approval") setTimeout(() => resolvePendingApproval(event.payload.requestId, true), 0);
      });
      const agent = new Agent(store, window);
      let step = 0;
      GeminiProvider.prototype.generate = async function* (input) {
        step++;
        if (step === 1) yield fc("create_file", { relativePath: "test.txt", content: "" });
        else if (step === 2) yield text("Created test.txt.");
        else if (step === 3) yield fc("write_file", { relativePath: "test.txt", content: "hello" });
        else yield text("Wrote hello into test.txt.");
      };
      const mk = (content) => ({ id: "m" + Date.now(), role: "user", content, createdAt: Date.now() });
      let conv = { id: "conv_scenario", title: "scenario", messages: [mk("Create a file named test.txt")], createdAt: Date.now(), updatedAt: Date.now() };
      const run1 = await agent.run(conv, ws);
      const filePath = path.join(ws.path, "test.txt");
      const afterCreate = fs.existsSync(filePath) ? fs.readFileSync(filePath, "utf8") : null;
      const run2 = await agent.run({ ...run1, messages: [...run1.messages, mk("write hello in it")], updatedAt: Date.now() }, ws);
      const afterWrite = fs.existsSync(filePath) ? fs.readFileSync(filePath, "utf8") : null;
      assert.equal(afterCreate, "", "run1 must create test.txt on disk");
      assert.equal(afterWrite, "hello", `run2 must write 'hello'; got ${JSON.stringify(afterWrite)}`);
      assert.equal(events.filter((e) => e.type === "approval").length, 2, "expected one approval per mutation");
      assert.ok(run1.messages.some((m) => m.content.includes("Created test.txt")), "run1 reply missing creation claim");
      assert.ok(run2.messages.some((m) => m.content.includes("hello")), "run2 reply missing hello");
      console.log(`      absolute path: ${filePath}`);
    });

    // ---- Scenario 7: chat mode has no tools and needs no workspace ----
    await check("chat mode generates without workspace or tools", async () => {
      const events = [];
      const captured = [];
      const window = makeWindow((event) => { events.push(event); });
      const agent = new Agent(store, window);
      const conversation = {
        id: "conv_chat", title: "chat",
        messages: [{ id: "m1", role: "user", content: "Hello!", createdAt: Date.now() }],
        createdAt: Date.now(), updatedAt: Date.now()
      };
      GeminiProvider.prototype.generate = async function* (input) {
        captured.push(input.tools);
        yield text("Hi there!");
      };
      const saved = await agent.chat(conversation);
      assert.equal(saved.messages.at(-1).content, "Hi there!");
      assert.equal(captured[0], undefined, "chat mode must not pass tools");
    });

    fs.rmSync(userData, { recursive: true, force: true });
  } catch (err) {
    failed++;
    console.error("  ✕ harness error:", err);
  }

  console.log(`\n${passed} passed, ${failed} failed`);
  app.exit(failed === 0 ? 0 : 1);
});
