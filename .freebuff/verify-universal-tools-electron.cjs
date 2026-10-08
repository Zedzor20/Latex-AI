/**
 * Universal tool access — end-to-end proof inside a real Electron main process.
 *
 * The agent is driven with an OpenRouter model served by the REAL
 * OpenAiCompatibleProvider (fetch is mocked). Proves that a NON-Gemini
 * provider can:
 *   1. create a real file via native function calling,
 *   2. create + edit a real file via the structured <tool_call> text protocol
 *      (the path models like Qwen/Gemma/Nemotron take when they lack native
 *      function calling),
 *   3. run multi-step tool chains from a single reply,
 * and that the tool result (success/verified) is fed back to the model.
 *
 * Run: npx electron .freebuff/verify-universal-tools-electron.cjs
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
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), "latex-universal-store-"));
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
    const { Agent } = await importDist("dist/main/agent.js");

    const store = new AppStore();
    store.setApiKey("sk-test-openrouter-123456", "openrouter");
    store.setSettings({
      provider: "openrouter",
      selectedModel: "openrouter/meta-llama/llama-3.3-70b-instruct",
      approvalMode: "trusted",
      terminalApprovalMode: "always",
      filesystemAccess: "workspace",
      autoSelectModel: false,
      temperature: 0.4,
      maxOutputTokens: 2048,
      theme: "dark",
      shell: "powershell"
    });

    function makeWindow(onEvent) {
      return { webContents: { send: (channel, payload) => { if (channel === "agent:event") onEvent(payload); } } };
    }

    function makeWorkspace() {
      const wsPath = fs.mkdtempSync(path.join(os.tmpdir(), "latex-universal-ws-"));
      return { id: "ws_universal", name: "universal-ws", path: wsPath, trusted: true, lastOpenedAt: Date.now() };
    }

    /**
     * Drive the agent against a scripted OpenAI-compatible API. Each element of
     * `script` is a chat-completion response body (assistant message). Captures
     * every request body so we can assert what the model actually received.
     */
    async function runOpenAiScenario(script, workspace) {
      const bodies = [];
      let callIndex = 0;
      const originalFetch = globalThis.fetch;
      globalThis.fetch = async (url, opts) => {
        assert.ok(String(url).endsWith("/chat/completions"), `unexpected url ${url}`);
        const body = JSON.parse(opts.body);
        bodies.push(body);
        const reply = script[callIndex];
        assert.ok(reply, `fetch called ${callIndex + 1} times but script has ${script.length}`);
        callIndex++;
        return new Response(JSON.stringify({ choices: [{ message: reply }] }), { status: 200, headers: { "Content-Type": "application/json" } });
      };
      const events = [];
      const window = makeWindow((event) => events.push(event));
      const agent = new Agent(store, window);
      const conversation = {
        id: "conv_universal",
        title: "universal",
        messages: [{ id: "m1", role: "user", content: "Do the task.", createdAt: Date.now() }],
        createdAt: Date.now(),
        updatedAt: Date.now()
      };
      try {
        const saved = await agent.run(conversation, workspace);
        return { saved, events, bodies, callCount: callIndex };
      } finally {
        globalThis.fetch = originalFetch;
      }
    }

    // ---- Scenario A: native tool calling through an OpenAI-compatible provider ----
    await check("openrouter native tool call → real file created, result fed back", async () => {
      const ws = makeWorkspace();
      const { saved, bodies, events, callCount } = await runOpenAiScenario([
        {
          role: "assistant",
          content: null,
          tool_calls: [
            { id: "call_a1", type: "function", function: { name: "create_file", arguments: JSON.stringify({ relativePath: "test.txt", content: "hello from qwen" }) } },
            { id: "call_a2", type: "function", function: { name: "write_file", arguments: JSON.stringify({ relativePath: "greeting.md", content: "# Hi" }) } }
          ]
        },
        { role: "assistant", content: "Created test.txt and greeting.md for you." }
      ], ws);

      const filePath = path.join(ws.path, "test.txt");
      const mdPath = path.join(ws.path, "greeting.md");
      assert.equal(fs.existsSync(filePath), true, "test.txt missing on disk");
      assert.equal(fs.readFileSync(filePath, "utf8"), "hello from qwen");
      assert.equal(fs.existsSync(mdPath), true, "greeting.md missing on disk (2nd tool call in same reply dropped?)");
      assert.equal(callCount, 2, "expected tool turn + final turn");

      // The system prompt must carry the tool catalog + protocol for non-Gemini models.
      const system = bodies[0].messages[0].content;
      assert.ok(system.includes("<tool_call>"), "system prompt missing tool protocol");
      assert.ok(system.includes("create_file(relativePath, content)"), "system prompt missing tool catalog");

      // Native tools must have REAL names and JSON-Schema params.
      const tools = bodies[0].tools;
      assert.ok(Array.isArray(tools) && tools.length >= 10, "native tools missing from request");
      const names = tools.map((t) => t.function.name);
      assert.ok(names.includes("create_file") && names.includes("edit_file"), "real tool names must reach the API");
      assert.ok(names.every((n) => n.length > 0), "empty tool names found");
      assert.equal(tools[0].function.parameters.type, "object", "schema types must be lowercase JSON Schema");

      // The follow-up request must include the real tool result.
      const followUp = bodies[1].messages;
      const joined = followUp.map((m) => m.content).join("\n");
      assert.ok(joined.includes("Tool result for create_file"), "model never saw create_file result");
      assert.ok(joined.includes("\"success\": true") && joined.includes("\"verified\": true"), "result missing success/verified");

      const toolEvents = events.filter((e) => e.type === "tool");
      assert.ok(toolEvents.some((e) => e.payload.name === "create_file" && e.payload.status === "ok"), "create_file tool event missing");
      assert.ok(toolEvents.some((e) => e.payload.name === "write_file" && e.payload.status === "ok"), "write_file tool event missing");
      assert.ok(saved.messages.at(-1).content.includes("Created test.txt"), "final reply missing");
      assert.ok(!saved.messages.at(-1).content.includes("<tool_call"), "raw protocol text leaked into final message");
    });

    // ---- Scenario B: no native function calling → structured text protocol ----
    await check("openrouter text protocol → real create+read+edit, change summary, clean reply", async () => {
      const ws = makeWorkspace();
      const { saved, bodies, events, callCount } = await runOpenAiScenario([
        {
          role: "assistant",
          content: "I'll create, read, then edit the file now.\n<tool_call>\n{\"name\": \"create_file\", \"arguments\": {\"relativePath\": \"b.txt\", \"content\": \"HELLO\"}}\n</tool_call>\n<tool_call>\n{\"name\": \"read_file\", \"arguments\": {\"relativePath\": \"b.txt\"}}\n</tool_call>\n<tool_call>\n{\"name\": \"edit_file\", \"arguments\": {\"relativePath\": \"b.txt\", \"oldText\": \"HELLO\", \"newText\": \"HELLO LATEX\"}}\n</tool_call>"
        },
        { role: "assistant", content: "Done — b.txt now says HELLO LATEX." }
      ], ws);

      const filePath = path.join(ws.path, "b.txt");
      assert.equal(fs.existsSync(filePath), true, "b.txt missing on disk");
      assert.equal(fs.readFileSync(filePath, "utf8"), "HELLO LATEX", "edit_file did not land");
      assert.equal(callCount, 2, "expected protocol turn + final turn");

      // The follow-up request must carry the real tool results (system message
      // legitimately contains the protocol example, so exclude it).
      const joined = bodies[1].messages.filter((m) => m.role !== "system").map((m) => m.content).join("\n");
      assert.ok(joined.includes("Tool result for create_file"), "create_file result not fed back");
      assert.ok(joined.includes("Tool result for read_file"), "read_file result not fed back");
      assert.ok(joined.includes("Tool result for edit_file"), "edit_file result not fed back");
      assert.ok(joined.includes("\"verified\": true"), "verified result missing");
      assert.ok(joined.includes("HELLO LATEX") || joined.includes("b.txt"), "read result missing file contents");
      assert.ok(!joined.includes("<tool_call>"), "raw protocol block leaked into model context");

      // A real change summary (diff) was produced for the edit.
      const changeEvents = events.filter((e) => e.type === "changes");
      assert.ok(changeEvents.length >= 1, "no change summary event emitted");
      const changes = changeEvents.flatMap((e) => e.payload);
      assert.ok(changes.some((c) => c.filePath === "b.txt" && typeof c.diff === "string" && c.diff.length > 0), "change summary missing diff");

      // Final message is clean prose.
      const final = saved.messages.at(-1).content;
      assert.ok(final.includes("HELLO LATEX"), `final reply missing: ${final}`);
      assert.ok(!final.includes("<tool_call"), "raw protocol text leaked into final message");
    });

    // ---- Scenario C: multi-step chain from a single protocol reply ----
    await check("one reply can create a directory + two files (multi-step chain)", async () => {
      const ws = makeWorkspace();
      const { saved, callCount } = await runOpenAiScenario([
        {
          role: "assistant",
          content: "Building the site.\n<tool_call>\n{\"name\": \"create_directory\", \"arguments\": {\"relativePath\": \"site\"}}\n</tool_call>\n<tool_call>\n{\"name\": \"create_file\", \"arguments\": {\"relativePath\": \"site/index.html\", \"content\": \"<h1>Hi</h1>\"}}\n</tool_call>\n<tool_call>\n{\"name\": \"create_file\", \"arguments\": {\"relativePath\": \"site/style.css\", \"content\": \"body { color: red; }\"}}\n</tool_call>"
        },
        { role: "assistant", content: "Your site is ready." }
      ], ws);

      const html = path.join(ws.path, "site", "index.html");
      const css = path.join(ws.path, "site", "style.css");
      assert.equal(fs.existsSync(html), true, "site/index.html missing");
      assert.equal(fs.existsSync(css), true, "site/style.css missing");
      assert.equal(fs.readFileSync(html, "utf8"), "<h1>Hi</h1>");
      assert.equal(fs.readFileSync(css, "utf8"), "body { color: red; }");
      assert.equal(callCount, 2, "expected chain turn + final turn");
      assert.ok(saved.messages.at(-1).content.includes("ready"), "final reply missing");
    });

    // ---- Scenario D: model that rejects the tools parameter still works ----
    await check("provider retries without tools when the model rejects them", async () => {
      const ws = makeWorkspace();
      const bodies = [];
      let callIndex = 0;
      const originalFetch = globalThis.fetch;
      globalThis.fetch = async (url, opts) => {
        const body = JSON.parse(opts.body);
        bodies.push(body);
        callIndex++;
        if (callIndex === 1) {
          assert.ok(body.tools, "first attempt must include tools");
          return new Response(JSON.stringify({ error: { message: "The model does not support the tools parameter" } }), { status: 400 });
        }
        assert.equal(body.tools, undefined, "retry must drop tools");
        return new Response(JSON.stringify({ choices: [{ message: { role: "assistant", content: "I'm a plain model with no tool support." } }] }), { status: 200, headers: { "Content-Type": "application/json" } });
      };
      const window = makeWindow(() => {});
      const agent = new Agent(store, window);
      const conversation = {
        id: "conv_d",
        title: "d",
        messages: [{ id: "m1", role: "user", content: "Create test.txt", createdAt: Date.now() }],
        createdAt: Date.now(),
        updatedAt: Date.now()
      };
      try {
        const saved = await agent.run(conversation, ws);
        assert.equal(callIndex, 2, "expected tools attempt + retry");
        assert.equal(saved.messages.at(-1).content, "I'm a plain model with no tool support.");
      } finally {
        globalThis.fetch = originalFetch;
      }
    });

    fs.rmSync(userData, { recursive: true, force: true });
  } catch (err) {
    failed++;
    console.error("  ✕ harness error:", err);
  }

  console.log(`\n${passed} passed, ${failed} failed`);
  app.exit(failed === 0 ? 0 : 1);
});
