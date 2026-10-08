/**
 * LIVE end-to-end verification: real Gemini API + real Agent + real disk.
 *
 * Uses the API key stored by the actual Latex app (real userData), creates a
 * real temp workspace, and asks Gemini to create a file. Auto-approves the
 * approval requests and asserts the file actually exists on disk with the
 * requested content.
 *
 * Run: npx electron .freebuff/verify-live-gemini.cjs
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
  let wsPath = null;
  try {
    // Use the real Latex app's userData so we read the key the user saved in Settings.
    app.setPath("userData", path.join(process.env.APPDATA || process.cwd(), "latex-agent"));
    const { AppStore } = await importDist("dist/main/store.js");
    const { Agent, resolvePendingApproval } = await importDist("dist/main/agent.js");
    const { GeminiProvider } = await importDist("dist/main/geminiProvider.js");

    const store = new AppStore();
    const apiKey = store.getApiKey();
    if (!apiKey) {
      console.error("✕ No Gemini API key stored — open the app and save one in Settings → AI first.");
      app.exit(1);
      return;
    }
    let settings = store.getSettings();
    if (!settings.selectedModel) {
      const models = await new GeminiProvider(apiKey).listModels();
      if (models.length === 0) {
        console.error("✕ No compatible models returned for this key.");
        app.exit(1);
        return;
      }
      settings = store.setSettings({ selectedModel: models[0].name });
      console.log(`(auto-selected model ${settings.selectedModel})`);
    }
    console.log(`using model: ${settings.selectedModel}`);

    wsPath = fs.mkdtempSync(path.join(os.tmpdir(), "latex-live-ws-"));
    const workspace = { id: "ws_live", name: "live-ws", path: wsPath, trusted: false, lastOpenedAt: Date.now() };

    const approvals = [];
    const events = [];
    const window = {
      webContents: {
        send: (channel, event) => {
          if (channel !== "agent:event") return;
          events.push(event);
          if (event.type === "approval") {
            approvals.push(event.payload);
            setTimeout(() => resolvePendingApproval(event.payload.requestId, true), 0);
          }
        }
      }
    };

    const agent = new Agent(store, window);
    const conversation = {
      id: "conv_live",
      title: "live test",
      messages: [
        { id: "m1", role: "user", content: "Create a file named live-test.txt inside the workspace containing exactly the text LiveGeminiProof42. Then tell me it is done.", createdAt: Date.now() }
      ],
      createdAt: Date.now(),
      updatedAt: Date.now()
    };

    const saved = await agent.run(conversation, workspace);
    const filePath = path.join(wsPath, "live-test.txt");
    const exists = fs.existsSync(filePath);
    const content = exists ? fs.readFileSync(filePath, "utf8") : "";
    const finalText = saved.messages.at(-1)?.content ?? "";

    console.log(`\nfile exists on disk: ${exists}`);
    console.log(`file content: ${JSON.stringify(content.slice(0, 120))}`);
    console.log(`approval requests seen: ${approvals.length}`);
    console.log(`tool events: ${events.filter((e) => e.type === "tool").map((e) => e.payload.name).join(", ")}`);
    console.log(`final reply: ${finalText.slice(0, 300).replace(/\n/g, " ")}`);

    assert.equal(exists, true, "live-test.txt was NOT created on disk");
    assert.ok(content.includes("LiveGeminiProof"), `content missing marker: ${content}`);
    assert.ok(approvals.length >= 1, "no approval request was emitted");
    assert.ok(events.some((e) => e.type === "tool" && e.payload.status === "ok"), "no successful tool event");
    console.log("\nLIVE END-TO-END PASSED — real Gemini → real agent → real disk write verified.");
    app.exit(0);
  } catch (err) {
    console.error("✕ live test failed:", err);
    app.exit(1);
  } finally {
    if (wsPath) setTimeout(() => { try { fs.rmSync(wsPath, { recursive: true, force: true }); } catch { /* ignore */ } }, 500);
  }
});
