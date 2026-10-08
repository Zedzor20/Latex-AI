/* Headless behavioral verification of Latex backend logic.
 * Drives the ACTUAL compiled code in dist/main (ESM) and asserts outcomes.
 * Run: node .freebuff/verify-logic.mjs
 */
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { ensureInsideWorkspace, realSafePath } from "../dist/main/security.js";
import { FileTools } from "../dist/main/fileTools.js";
import { runCommand } from "../dist/main/terminal.js";
import { GeminiProvider } from "../dist/main/geminiProvider.js";

let passed = 0;
let failed = 0;
function ok(name, fn) {
  try {
    fn();
    passed += 1;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`  ✗ ${name}\n    ${err.message}`);
  }
}
async function okAsync(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`  ✗ ${name}\n    ${err.message}`);
  }
}

const root = await fs.mkdtemp(path.join(os.tmpdir(), "latex-verify-"));
await fs.mkdir(path.join(root, "src"), { recursive: true });
await fs.writeFile(path.join(root, "src", "app.ts"), "console.log('hi from app');\n");
await fs.writeFile(path.join(root, "package.json"), "{}\n");
console.log(`Workspace: ${root}\n`);

// ---------------------------------------------------------------- security
console.log("== security.ts — workspace boundary ==");
await okAsync("ensureInsideWorkspace allows an inside path", async () => {
  const p = await ensureInsideWorkspace(root, "src/app.ts");
  assert.equal(p, path.join(root, "src", "app.ts"));
});
await okAsync("ensureInsideWorkspace blocks ../ traversal", async () => {
  await assert.rejects(() => ensureInsideWorkspace(root, "../secret.txt"));
});
await okAsync("ensureInsideWorkspace blocks nested ../ traversal", async () => {
  await assert.rejects(() => ensureInsideWorkspace(root, "src/../../secret.txt"));
});
await okAsync("ensureInsideWorkspace blocks absolute-path escape", async () => {
  await assert.rejects(() => ensureInsideWorkspace(root, path.join(os.tmpdir(), "other", "x.txt")));
});
await okAsync("realSafePath creates parents and stays inside", async () => {
  const p = await realSafePath(root, "deep/nested/new.txt");
  assert.ok(p.startsWith(root));
  assert.ok(p.endsWith("new.txt"));
});
await okAsync("realSafePath blocks traversal with parents", async () => {
  await assert.rejects(() => realSafePath(root, "../escape.txt"));
});

// ---------------------------------------------------------------- file tools
console.log("\n== fileTools.ts — full lifecycle ==");
const tools = new FileTools();
await okAsync("tree lists src dir + package.json", async () => {
  const tree = await tools.tree(root);
  const names = tree.map((n) => n.name);
  assert.ok(names.includes("src"));
  assert.ok(names.includes("package.json"));
});
await okAsync("listDirectory lists files in src", async () => {
  const entries = await tools.listDirectory(root, "src");
  assert.equal(entries[0].name, "app.ts");
});
await okAsync("readFile returns content", async () => {
  const content = await tools.readFile(root, "src/app.ts");
  assert.ok(content.includes("console.log"));
});
await okAsync("searchFiles finds by name", async () => {
  const hits = await tools.searchFiles(root, "app");
  assert.ok(hits.includes("src/app.ts"));
});
await okAsync("searchProject finds text with line numbers", async () => {
  const hits = await tools.searchProject(root, "console.log");
  assert.ok(hits.some((h) => h.file === "src/app.ts" && h.line === 1));
});
await okAsync("prepareWrite creates a pending change with a diff", async () => {
  const change = await tools.prepareWrite(root, "src/hello.txt", "Hello Latex\n");
  assert.equal(change.filePath, "src/hello.txt");
  assert.equal(change.previousContent, "");
  assert.ok(change.diff.includes("+Hello Latex"));
});
await okAsync("applyChange actually writes the file", async () => {
  const change = await tools.prepareWrite(root, "src/hello.txt", "Hello Latex\n");
  await tools.applyChange(root, change);
  const written = await fs.readFile(path.join(root, "src", "hello.txt"), "utf8");
  assert.equal(written, "Hello Latex\n");
});
await okAsync("applyChange overwrites existing files", async () => {
  const change = await tools.prepareWrite(root, "src/app.ts", "// replaced\n");
  await tools.applyChange(root, change);
  const written = await fs.readFile(path.join(root, "src", "app.ts"), "utf8");
  assert.equal(written, "// replaced\n");
});
await okAsync("rename moves the file", async () => {
  const res = await tools.renameFile(root, "src/hello.txt", "src/renamed.txt");
  assert.equal(res.success, true);
  await assert.rejects(() => fs.stat(path.join(root, "src", "hello.txt")));
  const stat = await fs.stat(path.join(root, "src", "renamed.txt"));
  assert.ok(stat.isFile());
});
await okAsync("deleteFile removes the file", async () => {
  const res = await tools.deleteFile(root, "src/renamed.txt");
  assert.equal(res.success, true);
  await assert.rejects(() => fs.stat(path.join(root, "src", "renamed.txt")));
});
await okAsync("readFile refuses paths outside the workspace", async () => {
  await assert.rejects(() => tools.readFile(root, "../outside.txt"));
});

// ---------------------------------------------------------------- terminal
console.log("\n== terminal.ts — real command execution ==");
await okAsync("runs a command in the workspace and captures stdout", async () => {
  const result = await runCommand(root, `node -e "console.log('LATEX_TERM_OK')"`, "powershell");
  assert.equal(result.exitCode, 0);
  assert.ok(result.stdout.includes("LATEX_TERM_OK"), `stdout was: ${result.stdout}`);
});
await okAsync("propagates a non-zero exit code (powershell)", async () => {
  const result = await runCommand(root, `node -e "process.exit(7)"`, "powershell");
  assert.equal(result.exitCode, 7);
});
// cmd.exe passes embedded double-quotes through literally (native cmd
// semantics), so use an unquoted command for the cmd exit-code test.
await okAsync("propagates a non-zero exit code (cmd)", async () => {
  const result = await runCommand(root, "node -e process.exit(5)", "cmd");
  assert.equal(result.exitCode, 5);
});
await okAsync("successful command exits 0 in both shells", async () => {
  const ps = await runCommand(root, `node -e "process.exit(0)"`, "powershell");
  const cmd = await runCommand(root, `node -e "process.exit(0)"`, "cmd");
  assert.equal(ps.exitCode, 0);
  assert.equal(cmd.exitCode, 0);
});

// ---------------------------------------------------------------- Gemini SSE parser
console.log("\n== geminiProvider.ts — SSE streaming parser (CRLF bug fix) ==");
const originalFetch = globalThis.fetch;
const makeSseBody = (sseText) => {
  const bytes = new TextEncoder().encode(sseText);
  return new ReadableStream({
    start(controller) {
      // Deliberately awkward chunk boundaries to exercise buffering.
      controller.enqueue(bytes.slice(0, 13));
      controller.enqueue(bytes.slice(13, 41));
      controller.enqueue(bytes.slice(41));
      controller.close();
    }
  });
};
const stubFetch = (sseText) => {
  globalThis.fetch = async () => new Response(makeSseBody(sseText), {
    status: 200,
    headers: { "Content-Type": "text/event-stream" }
  });
};

await okAsync("parses CRLF-delimited SSE events into text chunks", async () => {
  stubFetch(
    `data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: "Hello " }] } }] })}\r\n\r\n` +
    `data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: "world" }] } }] })}\r\n\r\n`
  );
  const provider = new GeminiProvider("test-key");
  const chunks = [];
  for await (const chunk of provider.generate({ model: "models/test", system: "", messages: [], temperature: 0, maxOutputTokens: 10 })) {
    chunks.push(chunk);
  }
  assert.equal(chunks.map((c) => c.text).join(""), "Hello world");
});
await okAsync("parses LF-delimited SSE events (regression)", async () => {
  stubFetch(
    `data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: "LF" }] } }] })}\n\n`
  );
  const provider = new GeminiProvider("test-key");
  const chunks = [];
  for await (const chunk of provider.generate({ model: "models/test", system: "", messages: [], temperature: 0, maxOutputTokens: 10 })) {
    chunks.push(chunk);
  }
  assert.equal(chunks.map((c) => c.text).join(""), "LF");
});
await okAsync("yields functionCall chunks with name and args", async () => {
  stubFetch(
    `data: ${JSON.stringify({ candidates: [{ content: { parts: [{ functionCall: { name: "read_file", args: { relativePath: "a.ts" } } }] } }] })}\r\n\r\n`
  );
  const provider = new GeminiProvider("test-key");
  const chunks = [];
  for await (const chunk of provider.generate({ model: "models/test", system: "", messages: [], temperature: 0, maxOutputTokens: 10 })) {
    chunks.push(chunk);
  }
  assert.equal(chunks[0].type, "functionCall");
  assert.equal(chunks[0].name, "read_file");
  assert.equal(chunks[0].args.relativePath, "a.ts");
});
await okAsync("surfaces API error messages", async () => {
  globalThis.fetch = async () => new Response(JSON.stringify({ error: { message: "API key not valid" } }), { status: 400 });
  const provider = new GeminiProvider("bad-key");
  await assert.rejects(() => provider.listModels(), /API key not valid/);
});
globalThis.fetch = originalFetch;

// ---------------------------------------------------------------- cleanup
await fs.rm(root, { recursive: true, force: true });

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
