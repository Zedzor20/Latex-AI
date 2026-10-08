/**
 * In-Electron proof of agent quota fallback: the selected Gemini model throws
 * a 429 quota error; the agent must switch to an OpenRouter model (from a
 * different provider), execute its tool call, and land a REAL file on disk.
 *
 * Run: npx electron .freebuff/verify-fallback-electron.cjs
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
  app.setPath("userData", fs.mkdtempSync(path.join(os.tmpdir(), "latex-fb-store-")));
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
    const { OpenAiCompatibleProvider } = await importDist("dist/main/openaiProvider.js");
    const { ProviderFactory } = await importDist("dist/main/providerService.js");

    await check("agent falls back to another provider on quota and completes the real write", async () => {
      const store = new AppStore();
      const keys = new Map([
        ["gemini", "test-key-gemini"],
        ["openrouter", "sk-test-openrouter"]
      ]);
      store.getApiKey = (provider) => keys.get(provider);
      store.getSettings = () => ({
        provider: "gemini",
        selectedModel: "models/gemini-2.5-flash",
        approvalMode: "always",
        terminalApprovalMode: "always",
        filesystemAccess: "workspace",
        pcControl: "ask",
        temperature: 0.4,
        maxOutputTokens: 2048,
        theme: "dark",
        shell: "powershell",
        autoSelectModel: true
      });
      store.saveConversation = (c) => c;

      // Gemini provider (selected model) fails with a quota error.
      GeminiProvider.prototype.generate = async function* () {
        throw new Error("429 You exceeded your current quota");
      };
      // OpenRouter provider executes a real tool call creating a file.
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), "latex-fb-ws-"));
      OpenAiCompatibleProvider.prototype.generate = async function* () {
        yield { type: "functionCall", name: "create_file", args: { relativePath: "fallback.txt", content: "from-fallback" } };
        yield { type: "text", text: "Done via fallback." };
      };
      // Model catalog for the fallback picker.
      ProviderFactory.prototype.listAllModels = async () => [
        { name: "openrouter/meta-llama/llama-3.3-70b-instruct", provider: "openrouter", displayName: "Llama 3.3 70B", supportsTools: true }
      ];

      const events = [];
      const window = { webContents: { send: (channel, payload) => {
        if (channel !== "agent:event") return;
        events.push(payload);
        if (payload?.type === "approval") {
          setTimeout(() => resolvePendingApproval(payload.payload?.requestId, true), 0);
        }
      } } };
      const agent = new Agent(store, window);
      const conversation = {
        id: "conv_fb", title: "fb",
        messages: [{ id: "m1", role: "user", content: "Create fallback.txt", createdAt: Date.now() }],
        createdAt: Date.now(), updatedAt: Date.now()
      };
      const workspace = { id: "ws_fb", name: "fb", path: dir, trusted: false, lastOpenedAt: Date.now() };

      const saved = await agent.run(conversation, workspace);

      assert.equal(fs.existsSync(path.join(dir, "fallback.txt")), true, "fallback model's file was not created on disk");
      assert.equal(fs.readFileSync(path.join(dir, "fallback.txt"), "utf8"), "from-fallback");
      assert.ok(saved.messages.at(-1).content.includes("fallback"), "final reply missing the fallback result");
      const switchStatus = events.find((e) => e.type === "status" && String(e.payload).includes("switching"));
      assert.ok(switchStatus, "no provider-switch status event was emitted");
      assert.equal(fs.existsSync(path.join(dir, "fallback.txt")), true);
      console.log(`      fallback landed real file: ${path.join(dir, "fallback.txt")}`);
      fs.rmSync(dir, { recursive: true, force: true });
    });
  } catch (err) {
    failed++;
    console.error("  ✕ harness error:", err);
  }

  console.log(`\n${passed} passed, ${failed} failed`);
  app.exit(failed === 0 ? 0 : 1);
});
