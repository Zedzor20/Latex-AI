/**
 * Provider layer verification (plain Node — imports built dist modules).
 * Verifies:
 *   - toolsToOpenAi conversion (Gemini tool → OpenAI function)
 *   - providerOfModel / qualifyModel routing (openrouter/, minimax/, groq/ prefixes)
 *   - capability inference for OpenRouter/Groq/MiniMax model metadata
 *   - isQuotaError detection
 *   - agent quota-fallback picks a different provider's model
 *   - Gemini models keep working (no provider regressions)
 *
 * Run: node .freebuff/verify-providers.mjs
 */
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const importDist = (p) => import(pathToFileURL(path.join(ROOT, p)).href);

let passed = 0;
let failed = 0;
const check = (name, fn) =>
  Promise.resolve()
    .then(fn)
    .then(() => { passed++; console.log(`  ✓ ${name}`); })
    .catch((err) => { failed++; console.error(`  ✕ ${name}\n    ${err.message}`); });

const { toolsToOpenAi } = await importDist("dist/main/openaiProvider.js");
const { providerOfModel, qualifyModel, isQuotaError } = await importDist("dist/main/providerService.js");
const { toolDeclarations, toolCatalogText } = await importDist("dist/main/tools.js");
const { parseTextToolCalls, stripToolCallBlocks, containsToolCall } = await importDist("dist/main/toolProtocol.js");

await check("toolsToOpenAi converts REAL Gemini toolDeclarations to OpenAI functions", () => {
  // The agent passes Gemini-format declarations: [{ functionDeclarations: [...] }]
  const decls = toolDeclarations(true, "workspace");
  const converted = toolsToOpenAi(decls);
  assert.ok(converted.length >= 10, `expected many tools, got ${converted.length}`);
  assert.equal(converted[0].type, "function");
  const names = converted.map((t) => t.function.name);
  assert.ok(names.includes("create_file") && names.includes("read_file") && names.includes("edit_file"), `core tools missing: ${names.slice(0, 8)}`);
  assert.ok(names.every((n) => n && n.length > 0), "empty tool names must never be sent to OpenAI-compatible providers");
  assert.equal(converted[0].function.parameters.type, "object");
  // Defensive: OpenAI-shaped input still converts.
  const legacy = toolsToOpenAi([
    { function: { name: "read_file", description: "Read a file", parameters: { type: "object", properties: { path: { type: "string" } } } } }
  ]);
  assert.equal(legacy[0].function.name, "read_file");
  assert.equal(toolsToOpenAi(undefined), undefined);
});

await check("toolCatalogText lists every registered tool with arg names", () => {
  const catalog = toolCatalogText();
  assert.ok(catalog.includes("create_file(relativePath, content)"), "catalog must show exact arg names");
  assert.ok(catalog.includes("edit_file(relativePath, oldText, newText)"), "edit_file args missing");
  assert.ok(catalog.includes("run_command(command)"), "run_command args missing");
});

await check("parseTextToolCalls extracts <tool_call> blocks and fenced tool JSON", () => {
  const calls = parseTextToolCalls(`I'll create it for you.
<tool_call>
{"name": "create_file", "arguments": {"relativePath": "a.txt", "content": "hello"}}
</tool_call>
<tool_call>
{"name": "edit_file", "arguments": {"relativePath": "a.txt", "oldText": "hello", "newText": "bye"}}
</tool_call>`);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].name, "create_file");
  assert.deepEqual(calls[0].args, { relativePath: "a.txt", content: "hello" });
  assert.equal(calls[1].name, "edit_file");
  // Fenced JSON variant
  const fenced = parseTextToolCalls('```json\n{"type": "tool_call", "name": "read_file", "arguments": {"relativePath": "a.txt"}}\n```');
  assert.equal(fenced.length, 1);
  assert.equal(fenced[0].name, "read_file");
  // Malformed blocks are never parsed into calls
  assert.equal(parseTextToolCalls("<tool_call>not json</tool_call>").length, 0);
  assert.equal(parseTextToolCalls("plain prose").length, 0);
});

await check("stripToolCallBlocks removes protocol text, keeps prose", () => {
  const out = stripToolCallBlocks(`Creating now.
<tool_call>
{"name": "create_file", "arguments": {"relativePath": "a.txt", "content": "hello"}}
</tool_call>`);
  assert.ok(out.includes("Creating now."), "prose must survive");
  assert.ok(!out.includes("<tool_call"), "block must be stripped");
  assert.equal(containsToolCall('<tool_call>{"name":"x"}</tool_call>'), true);
  assert.equal(containsToolCall("hello there"), false);
});

await check("providerOfModel routes prefixed model names", () => {
  assert.equal(providerOfModel("openrouter/meta-llama/llama-3.3-70b-instruct"), "openrouter");
  assert.equal(providerOfModel("minimax/MiniMax-M3"), "minimax");
  assert.equal(providerOfModel("groq/llama-3.3-70b-versatile"), "groq");
  assert.equal(providerOfModel("models/gemini-2.5-flash"), "gemini");
  assert.equal(providerOfModel("gemini-2.5-flash"), "gemini");
});

await check("qualifyModel adds provider prefixes and normalizes ids", () => {
  assert.equal(qualifyModel({ name: "llama-3.3-70b", provider: "openrouter" }).name, "openrouter/llama-3.3-70b");
  assert.equal(qualifyModel({ name: "openrouter/llama-3.3-70b", provider: "openrouter" }).name, "openrouter/llama-3.3-70b");
  assert.equal(qualifyModel({ name: "gemini-2.5-flash" }).name, "models/gemini-2.5-flash");
  assert.equal(qualifyModel({ name: "models/gemini-2.5-flash", provider: "gemini" }).name, "models/gemini-2.5-flash");
});

await check("isQuotaError detects quota/rate-limit failures", () => {
  assert.equal(isQuotaError("429 You exceeded your current quota"), true);
  assert.equal(isQuotaError("RESOURCE_EXHAUSTED: Rate limit"), true);
  assert.equal(isQuotaError("model is overloaded"), true);
  assert.equal(isQuotaError("invalid api key"), false);
  assert.equal(isQuotaError("network error"), false);
});

// ---- capability metadata for OpenAI-compatible model lists (no network) ----
const { OpenAiCompatibleProvider } = await importDist("dist/main/openaiProvider.js");

await check("openai provider parses model list with metadata (mocked fetch)", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, _opts) => {
    assert.ok(String(url).includes("/models"), `unexpected url ${url}`);
    return new Response(JSON.stringify({
      data: [
        { id: "meta-llama/llama-3.3-70b-instruct", pricing: { prompt: "0", completion: "0" }, context_length: 131072 },
        { id: "deepseek/deepseek-r1", pricing: { prompt: "0.55", completion: "2.19" }, context_length: 163840 },
        { id: "google/gemini-2.5-flash", pricing: { prompt: "0.3", completion: "2.5" } },
        { id: "moonshotai/kimi-k2", pricing: { prompt: "0", completion: "0" }, context_length: 262144 }
      ]
    }), { status: 200, headers: { "Content-Type": "application/json" } });
  };
  try {
    const provider = new OpenAiCompatibleProvider("openrouter", "sk-test");
    const models = await provider.listModels(true);
    assert.equal(models.length, 4);
    const llama = models.find((m) => m.name.includes("llama-3.3-70b"));
    assert.equal(llama.isFree, true, "free pricing not detected");
    assert.equal(llama.contextLength, 131072);
    assert.equal(llama.supportsTools, true, "instruct model should support tools");
    const r1 = models.find((m) => m.name.includes("deepseek-r1"));
    assert.equal(r1.isFree, false);
    assert.equal(r1.supportsReasoning, true, "r1 should be reasoning");
    const kimi = models.find((m) => m.name.includes("kimi-k2"));
    assert.equal(kimi.isFree, true);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

await check("groq model list normalization (mocked fetch)", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    assert.ok(String(url).includes("api.groq.com"), `unexpected url ${url}`);
    return new Response(JSON.stringify({
      data: [
        { id: "llama-3.3-70b-versatile", context_length: 131072 },
        { id: "whisper-large-v3-turbo", context_length: 0 },
        { id: "deepseek-r1-distill-llama-70b", context_length: 131072 }
      ]
    }), { status: 200 });
  };
  try {
    const provider = new OpenAiCompatibleProvider("groq", "gsk-test");
    const models = await provider.listModels(true);
    assert.equal(models.length, 3);
    assert.equal(models.every((m) => m.provider === "groq"), true);
    assert.equal(models.find((m) => m.name === "llama-3.3-70b-versatile").supportsTools, true);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

// ---- openai provider generate: function-call output (mocked fetch) ----
await check("openai provider generate sends real tool names and returns functionCall", async () => {
  const originalFetch = globalThis.fetch;
  const seenTools = {};
  globalThis.fetch = async (url, opts) => {
    assert.ok(String(url).endsWith("/chat/completions"));
    const body = JSON.parse(opts.body);
    // Only the Latex provider prefix is stripped; the org/model id is preserved.
    assert.equal(body.model, "meta-llama/llama-3.3-70b-instruct", "model id must be normalized");
    assert.ok(Array.isArray(body.tools) && body.tools[0].type === "function", "tools must be OpenAI functions");
    const names = body.tools.map((t) => t.function.name);
    assert.ok(names.length > 10, `expected full catalog, got ${names.length}`);
    assert.ok(names.includes("create_file") && names.includes("edit_file"), `real tool names must survive conversion: ${names.slice(0, 5)}`);
    assert.ok(names.every((n) => n.length > 0), "no empty tool names may reach the API");
    seenTools.names = names;
    assert.equal(body.messages[0].role, "system");
    return new Response(JSON.stringify({
      choices: [{ message: { role: "assistant", content: null, tool_calls: [{ id: "call_1", type: "function", function: { name: "create_file", arguments: "{\"relativePath\":\"test.txt\",\"content\":\"hello\"}" } }] } }]
    }), { status: 200 });
  };
  try {
    const provider = new OpenAiCompatibleProvider("openrouter", "sk-test");
    const chunks = [];
    for await (const chunk of provider.generate({
      model: "openrouter/meta-llama/llama-3.3-70b-instruct",
      system: "sys",
      messages: [{ role: "user", parts: [{ text: "hi" }] }],
      tools: toolDeclarations(true, "workspace"),
      temperature: 0.4,
      maxOutputTokens: 2048
    })) {
      chunks.push(chunk);
    }
    assert.equal(chunks.length, 1);
    assert.equal(chunks[0].type, "functionCall");
    assert.equal(chunks[0].name, "create_file");
    assert.deepEqual(chunks[0].args, { relativePath: "test.txt", content: "hello" });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

await check("openai provider generate returns text reply", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({
    choices: [{ message: { role: "assistant", content: "Hello there!" } }]
  }), { status: 200 });
  try {
    const provider = new OpenAiCompatibleProvider("groq", "gsk-test");
    const chunks = [];
    for await (const chunk of provider.generate({
      model: "groq/llama-3.3-70b-versatile",
      system: "sys",
      messages: [{ role: "user", parts: [{ text: "hi" }] }],
      tools: undefined,
      temperature: 0.4,
      maxOutputTokens: 2048
    })) chunks.push(chunk);
    assert.equal(chunks.length, 1);
    assert.equal(chunks[0].type, "text");
    assert.equal(chunks[0].text, "Hello there!");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

// ---- provider errors map to friendly quota/invalid-key messages ----
await check("provider error mapping: 429 quota and 401 key", async () => {
  const originalFetch = globalThis.fetch;
  let mode = "quota";
  globalThis.fetch = async () => {
    const body = mode === "quota" ? { error: { message: "You exceeded your current quota" } } : { error: { message: "Invalid API key" } };
    return new Response(JSON.stringify(body), { status: mode === "quota" ? 429 : 401 });
  };
  try {
    const provider = new OpenAiCompatibleProvider("openrouter", "sk-test");
    await assert.rejects(() => provider.testConnection(), /quota/i);
    mode = "key";
    await assert.rejects(() => provider.testConnection(), /key/i);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

await check("model that rejects tools param is retried without native tools", async () => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async (url, opts) => {
    calls++;
    const body = JSON.parse(opts.body);
    if (calls === 1) {
      assert.ok(body.tools, "first attempt must include tools");
      return new Response(JSON.stringify({ error: { message: "The model does not support the 'tools' parameter" } }), { status: 400 });
    }
    assert.equal(body.tools, undefined, "retry must drop tools");
    return new Response(JSON.stringify({ choices: [{ message: { role: "assistant", content: "Here is my answer." } }] }), { status: 200 });
  };
  try {
    const provider = new OpenAiCompatibleProvider("groq", "gsk-test");
    const chunks = [];
    for await (const chunk of provider.generate({
      model: "groq/qwen-2.5-32b",
      system: "sys",
      messages: [{ role: "user", parts: [{ text: "hi" }] }],
      tools: toolDeclarations(true, "workspace"),
      temperature: 0.4,
      maxOutputTokens: 2048
    })) chunks.push(chunk);
    assert.equal(chunks.length, 1);
    assert.equal(chunks[0].type, "text");
    assert.equal(calls, 2, "expected exactly one retry");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

// The agent quota-fallback proof runs in Electron (.freebuff/verify-fallback-electron.cjs)
// because AppStore requires Electron's safeStorage. The provider-level pieces are
// covered above (quota detection + routing + model metadata).

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
