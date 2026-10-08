/**
 * Real-disk verification of the compiled Latex filesystem layer.
 * Drives the actual dist/main modules (fileTools, security, tools, terminal)
 * against a real temporary workspace and asserts state transitions on disk.
 *
 * Run: node .freebuff/verify-filesystem.mjs
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import assert from "node:assert/strict";

const { FileTools } = await import("../dist/main/fileTools.js");
const { safePath, realSafePath, ensureInsideWorkspace } = await import("../dist/main/security.js");
const { getTool, toolDeclarations } = await import("../dist/main/tools.js");
const { isDangerousCommand } = await import("../dist/main/terminal.js");

const root = fs.mkdtempSync(path.join(os.tmpdir(), "latex-verify-"));
const tools = new FileTools();
let passed = 0;
let failed = 0;

function check(name, fn) {
  return Promise.resolve()
    .then(fn)
    .then(() => { passed++; console.log(`  ✓ ${name}`); })
    .catch((err) => { failed++; console.error(`  ✕ ${name}\n    ${err.message}`); });
}

function read(rel) {
  return fs.readFileSync(path.join(root, rel), "utf8");
}
function exists(rel) {
  return fs.existsSync(path.join(root, rel));
}

console.log("workspace:", root);

// ---------- security: path containment ----------
await check("rejects ../ traversal", async () => {
  await assert.rejects(() => safePath(root, "../outside.txt"), /outside the approved workspace/);
});
await check("rejects nested ../../ traversal", async () => {
  await assert.rejects(() => safePath(root, "src/../../secret.txt"), /outside/);
});
await check("rejects absolute-path escape", async () => {
  await assert.rejects(() => safePath(root, "C:\\Windows\\system32\\x.txt"), /outside/);
  await assert.rejects(() => safePath(root, "/etc/passwd"), /outside/);
});
await check("rejects trailing-dot escape", async () => {
  await assert.rejects(() => safePath(root, "src/..\\..\\..\\secret"), /outside/);
});
await check("allows deep valid paths", async () => {
  const p = await safePath(root, "a/b/c/file.txt");
  assert.ok(path.relative(root, p).startsWith("a"));
});
await check("ensureInsideWorkspace blocks escapes", async () => {
  await assert.rejects(() => ensureInsideWorkspace(root, "..\\..\\x"), /outside/);
});

// ---------- file tools: full lifecycle ----------
await check("create_file writes real content", async () => {
  const res = await tools.createFile(root, "test.txt", "Hello Latex");
  assert.equal(res.success, true);
  assert.equal(res.verified, true);
  assert.equal(read("test.txt"), "Hello Latex");
});
await check("create_file fails when file exists", async () => {
  const res = await tools.createFile(root, "test.txt", "again");
  assert.equal(res.success, false);
  assert.ok(/already exists/.test(res.error ?? ""));
});
await check("file_exists is truthful", async () => {
  assert.equal(await tools.fileExists(root, "test.txt"), true);
  assert.equal(await tools.fileExists(root, "nope.txt"), false);
});
await check("read_file returns actual content", async () => {
  assert.equal(await tools.readFile(root, "test.txt"), "Hello Latex");
});
await check("edit_file replaces oldText and verifies", async () => {
  const res = await tools.editFile(root, "test.txt", "Hello Latex", "Hello World");
  assert.equal(res.success, true);
  assert.equal(res.verified, true);
  assert.equal(read("test.txt"), "Hello World");
});
await check("edit_file fails when oldText missing (no fake success)", async () => {
  const res = await tools.editFile(root, "test.txt", "Nope not here", "x");
  assert.equal(res.success, false);
  assert.ok(/not found/.test(res.error ?? ""));
  assert.equal(read("test.txt"), "Hello World"); // untouched
});
await check("rename_file moves on disk", async () => {
  const res = await tools.renameFile(root, "test.txt", "hello.txt");
  assert.equal(res.success, true);
  assert.equal(exists("test.txt"), false);
  assert.equal(exists("hello.txt"), true);
});
await check("create_directory creates real folder", async () => {
  const res = await tools.createDirectory(root, "TestFolder");
  assert.equal(res.success, true);
  assert.ok(fs.statSync(path.join(root, "TestFolder")).isDirectory());
});
await check("copy_file copies and verifies content", async () => {
  const res = await tools.copyFile(root, "hello.txt", "TestFolder/hello-copy.txt");
  assert.equal(res.success, true);
  assert.equal(read("TestFolder/hello-copy.txt"), "Hello World");
});
await check("move_file moves across dirs", async () => {
  const res = await tools.renameFile(root, "hello.txt", "TestFolder/hello.txt");
  assert.equal(res.success, true);
  assert.equal(exists("hello.txt"), false);
  assert.equal(exists("TestFolder/hello.txt"), true);
});
await check("get_file_info reports real stat data", async () => {
  const info = await tools.getFileInfo(root, "TestFolder/hello.txt");
  assert.equal(info.name, "hello.txt");
  assert.equal(info.isFile, true);
  assert.ok(info.sizeBytes > 0);
  assert.ok(info.modifiedAt);
});
await check("delete_file removes and verifies", async () => {
  const res = await tools.deleteFile(root, "TestFolder/hello-copy.txt");
  assert.equal(res.success, true);
  assert.equal(exists("TestFolder/hello-copy.txt"), false);
});
await check("delete_directory removes folder and contents", async () => {
  const res = await tools.deleteDirectory(root, "TestFolder");
  assert.equal(res.success, true);
  assert.equal(exists("TestFolder"), false);
});
await check("prepareWrite diff + applyChange verifies", async () => {
  const change = await tools.prepareWrite(root, "hello.txt", "Hello Verified");
  const res = await tools.applyChange(root, change);
  assert.equal(res.success, true);
  assert.equal(read("hello.txt"), "Hello Verified");
});
await check("applyChange rejects external modification (conflict)", async () => {
  const change = await tools.prepareWrite(root, "hello.txt", "I am new content");
  fs.writeFileSync(path.join(root, "hello.txt"), "changed externally!", "utf8");
  await assert.rejects(() => tools.applyChange(root, change), /changed outside Latex/);
  assert.equal(read("hello.txt"), "changed externally!"); // untouched
});
await check("applyChange detects externally-created file", async () => {
  const change = await tools.prepareWrite(root, "fresh.txt", "mine");
  fs.writeFileSync(path.join(root, "fresh.txt"), "yours", "utf8");
  await assert.rejects(() => tools.applyChange(root, change), /created outside Latex/);
});
await check("undo of a created file (revert to empty) is allowed", async () => {
  // Simulate: agent prepared a create (existed=false), applied it, then the UI
  // reverts it by writing the previous (empty) content back.
  const create = await tools.prepareWrite(root, "created-then-undone.txt", "hello");
  assert.equal(create.existed, false);
  const applied = await tools.applyChange(root, create);
  assert.equal(applied.success, true);
  assert.equal(read("created-then-undone.txt"), "hello");
  const revert = { ...create, previousContent: "hello", nextContent: "", status: "pending" };
  const undone = await tools.applyChange(root, revert);
  assert.equal(undone.success, true, "undo of creation must not be blocked by the existed guard");
});
await check("edit_file tolerates CRLF/LF line-ending mismatch (Windows)", async () => {
  // Windows-style file: lines end with \r\n. The model sends oldText with \n.
  fs.writeFileSync(path.join(root, "crlf.txt"), "line one\r\nline two\r\n", "utf8");
  const res = await tools.editFile(root, "crlf.txt", "line two", "line TWO");
  assert.equal(res.success, true, res.error);
  const content = read("crlf.txt");
  assert.ok(content.includes("line TWO"), "replacement missing");
  assert.ok(content.includes("\r\n"), "CRLF endings must be preserved outside the edit");
  assert.ok(!content.includes("line two\r\n"), "old line must be gone");
});
await check("prepareEdit tolerates CRLF mismatch too (change pipeline)", async () => {
  fs.writeFileSync(path.join(root, "crlf2.txt"), "alpha\r\nbeta\r\n", "utf8");
  const { change, matches } = await tools.prepareEdit(root, "crlf2.txt", "beta", "BETA");
  assert.equal(matches, 1);
  const res = await tools.applyChange(root, change);
  assert.equal(res.success, true);
  assert.ok(read("crlf2.txt").includes("BETA"));
});
await check("tree / listDirectory reflect real fs", async () => {
  const tree = await tools.tree(root, 2);
  const names = JSON.stringify(tree);
  assert.ok(names.includes("hello.txt"));
  const list = await tools.listDirectory(root, ".");
  assert.ok(list.some((n) => n.name === "hello.txt"));
});
await check("searchFiles finds real file", async () => {
  const hits = await tools.searchFiles(root, "hello.txt");
  assert.ok(hits.some((h) => h.includes("hello.txt")));
});
await check("getWorkspaceInfo detects git + frameworks", async () => {
  fs.mkdirSync(path.join(root, ".git"), { recursive: true });
  fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ dependencies: { react: "^18", typescript: "^5" }, devDependencies: { vite: "^6" } }), "utf8");
  const info = await tools.getWorkspaceInfo(root);
  assert.equal(info.isGitRepository, true);
  assert.ok(info.frameworks.includes("React"));
  assert.ok(info.frameworks.includes("TypeScript"));
  assert.ok(info.frameworks.includes("Vite"));
});

// ---------- tool registry ----------
await check("registry exposes all required tools", async () => {
  const required = ["read_file", "write_file", "create_file", "edit_file", "delete_file", "rename_file", "move_file", "copy_file", "list_directory", "create_directory", "delete_directory", "search_files", "file_exists", "get_file_info"];
  // move_file is served by rename_file's schema (alias documented in description)
  for (const name of required) {
    if (name === "move_file") continue;
    assert.ok(getTool(name), `missing tool ${name}`);
  }
  const decls = JSON.stringify(toolDeclarations(true));
  for (const name of ["create_file", "edit_file", "delete_file", "run_command"]) {
    assert.ok(decls.includes(name), `declaration missing ${name}`);
  }
});
await check("approval policy: always mode asks for writes", async () => {
  const tool = getTool("write_file");
  const policy = tool.approvalPolicy({ relativePath: "a.txt", content: "x" }, { approvalMode: "always", terminalApprovalMode: "always" });
  assert.equal(policy.needed, true);
});
await check("approval policy: workspace-only auto-applies safe writes", async () => {
  const tool = getTool("write_file");
  const policy = tool.approvalPolicy({}, { approvalMode: "destructive", terminalApprovalMode: "always" });
  assert.equal(policy.needed, false);
});
await check("approval policy: delete always asks below autonomous", async () => {
  const tool = getTool("delete_file");
  for (const mode of ["always", "destructive", "trusted"]) {
    assert.equal(tool.approvalPolicy({}, { approvalMode: mode, terminalApprovalMode: "always" }).needed, true, mode);
  }
  assert.equal(tool.approvalPolicy({}, { approvalMode: "autonomous", terminalApprovalMode: "always" }).needed, false);
});

// ---------- terminal ----------
await check("isDangerousCommand flags destructive commands", async () => {
  assert.equal(isDangerousCommand("del file.txt"), true);
  assert.equal(isDangerousCommand("Remove-Item -Recurse build"), true);
  assert.equal(isDangerousCommand("shutdown /s"), true);
  assert.equal(isDangerousCommand("npm --version"), false);
  assert.equal(isDangerousCommand("git status"), false);
});

// ---------- cleanup ----------
fs.rmSync(root, { recursive: true, force: true });

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
