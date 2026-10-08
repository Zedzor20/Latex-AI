/* Verify Full PC Access + PC control tools in the real Electron main process.
 * Drives FileTools in BOTH modes against the real filesystem and exercises the
 * real pcTools (system info, processes, disk, drive enumeration). No Gemini
 * calls — pure tool-level proof on the actual Windows machine.
 */
const { app } = require("electron");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

let passed = 0;
let failed = 0;
function ok(name, cond, extra) {
  if (cond) { passed++; console.log(`  ✓ ${name}`); }
  else { failed++; console.log(`  ✕ ${name}${extra ? " — " + extra : ""}`); }
}

app.whenReady().then(async () => {
  try {
    // Load built modules (main-process TS compiles to dist/main).
    const distDir = path.join(__dirname, "..", "dist", "main");
    const { FileTools } = await import(pathToFileURL(path.join(distDir, "fileTools.js")).href);
    const { fullAccessPath } = await import(pathToFileURL(path.join(distDir, "security.js")).href);
    const pc = await import(pathToFileURL(path.join(distDir, "pcTools.js")).href);
    const tools = await import(pathToFileURL(path.join(distDir, "tools.js")).href);

    const workspaceRoot = path.join(os.tmpdir(), "latex-fullaccess-test-" + Date.now());
    fs.mkdirSync(workspaceRoot, { recursive: true });

    console.log("\n[1] Workspace-only mode — containment still enforced");
    {
      const ft = new FileTools(); // mode defaults to "workspace"
      const rel = await ft.createFile(workspaceRoot, "test.txt", "hello");
      ok("create test.txt inside workspace", rel.success === true && rel.verified === true);
      const onDisk = fs.readFileSync(path.join(workspaceRoot, "test.txt"), "utf8");
      ok("file physically exists with content 'hello'", onDisk === "hello");
      const read = await ft.readFile(workspaceRoot, "test.txt");
      ok("read_file returns 'hello'", read === "hello");
      let blocked = false;
      try {
        await ft.createFile(workspaceRoot, "C:\\Windows\\system32\\evil.txt", "x");
      } catch { blocked = true; }
      ok("absolute path outside workspace is BLOCKED in workspace mode", blocked);
    }

    console.log("\n[2] Full PC Access mode — absolute paths allowed, real writes");
    {
      const ft = new FileTools();
      ft.setMode("full");
      const desktop = path.join(os.homedir(), "Desktop");
      const target = path.join(desktop, "LatexFullAccessTest.txt");
      try {
        const created = await ft.createFile(undefined, target, "FullAccessProof");
        ok("create_file with absolute Desktop path succeeds", created.success === true && created.verified === true);
        ok("file physically exists on Desktop", fs.existsSync(target));
        ok("content verified", fs.readFileSync(target, "utf8") === "FullAccessProof");
        const edited = await ft.editFile(undefined, target, "FullAccessProof", "FullAccessProof-Edited");
        ok("edit_file on Desktop works", edited.success === true);
        ok("edited content on disk", fs.readFileSync(target, "utf8") === "FullAccessProof-Edited");
        const del = await ft.deleteFile(undefined, target);
        ok("delete_file removes the Desktop file", del.success === true && !fs.existsSync(target));
      } finally {
        try { fs.unlinkSync(target); } catch {}
      }
      // Relative path in full mode resolves against home dir.
      const relTarget = path.join(os.homedir(), "latex-fullaccess-relative.txt");
      try {
        const created = await ft.createFile(undefined, "latex-fullaccess-relative.txt", "rel");
        ok("relative path in full mode resolves to home dir", created.success === true && fs.existsSync(relTarget));
      } finally {
        try { fs.unlinkSync(relTarget); } catch {}
      }
      // Blocked: workspace-root still not required, but empty target rejected.
      let emptyRejected = false;
      try { await ft.createFile(undefined, "", "x"); } catch { emptyRejected = true; }
      ok("empty path rejected", emptyRejected);
    }

    console.log("\n[3] Path resolver (fullAccessPath)");
    {
      const abs = await fullAccessPath("C:\\Users\\user\\Desktop\\a.txt");
      ok("absolute path passes through", abs === "C:\\Users\\user\\Desktop\\a.txt");
      const rel = await fullAccessPath("notes.txt", "C:\\Work");
      ok("relative resolves against workspace", rel === "C:\\Work\\notes.txt");
      let unc = false;
      try { await fullAccessPath("\\\\server\\share\\x.txt"); } catch { unc = true; }
      ok("UNC path rejected", unc);
    }

    console.log("\n[4] PC tools — real data");
    {
      const sys = await pc.getSystemInfo();
      ok("get_system_info returns hostname/platform", sys.success === true && !!sys.data.hostname && sys.data.platform === "win32");
      const cpu = await pc.getCpuInfo();
      ok("get_cpu_info returns a CPU model", cpu.success === true && typeof cpu.data.model === "string" && cpu.data.model.length > 0);
      const mem = await pc.getMemoryInfo();
      ok("get_memory_info returns memory > 0", mem.success === true && mem.data.totalBytes > 0);
      const disk = await pc.getDiskInfo();
      ok("get_disk_info lists at least C:", disk.success === true && disk.data.drives.some((d) => d.drive === "C:\\"));
      const procs = await pc.listProcesses();
      ok("list_processes returns processes", procs.success === true && procs.data.count > 5);
      const env = await pc.getEnvironmentInfo();
      ok("get_environment_info returns env (no secrets)", env.success === true && Object.keys(env.data.env).length > 3);
      const urlBad = await pc.openUrl("not-a-url");
      ok("open_url rejects non-http URLs", urlBad.success === false);
      const appBad = await pc.openApplication("definitely-not-an-app-xyz");
      ok("open_application rejects unknown apps", appBad.success === false);
    }

    console.log("\n[5] Tool registry — new tools declared, policies correct");
    {
      const decls = tools.toolDeclarations(false, "full");
      const names = decls[0].functionDeclarations.map((d) => d.name);
      for (const n of ["open_file", "open_folder", "reveal_in_explorer", "open_application", "open_url", "get_system_info", "get_cpu_info", "get_memory_info", "get_disk_info", "list_processes", "take_screenshot", "keyboard_type", "mouse_click", "create_file", "read_file"]) {
        ok(`tool declared: ${n}`, names.includes(n));
      }
      const wsOnly = tools.toolDeclarations(false, "workspace");
      const wsNames = wsOnly[0].functionDeclarations.map((d) => d.name);
      ok("file tools hidden in workspace mode without workspace", !wsNames.includes("create_file"));
      ok("pc tools visible regardless of workspace", wsNames.includes("open_url"));
    }

    console.log("\n[6] Permission gating — pcControl=off blocks computer control");
    {
      const gateCtx = { workspace: undefined, mode: "full", settings: { pcControl: "off", shell: "powershell", approvalMode: "autonomous", terminalApprovalMode: "autonomous", filesystemAccess: "full" }, fileTools: new FileTools(), collectChange: () => {} };
      const gated = await tools.getTool("open_application").execute(gateCtx, { name: "notepad" });
      ok("open_application blocked when pcControl=off", gated.success === false && /turned off/i.test(gated.error || ""));
      const policy = tools.getTool("keyboard_type").approvalPolicy({ text: "hi" }, { pcControl: "ask" });
      ok("pcControl=ask requires approval", policy.needed === true);
      const policyOn = tools.getTool("keyboard_type").approvalPolicy({ text: "hi" }, { pcControl: "on" });
      ok("pcControl=on does not require approval", policyOn.needed === false);
    }

    console.log(`\nRESULT: ${passed} passed, ${failed} failed`);
    app.exit(failed === 0 ? 0 : 1);
  } catch (err) {
    console.error("HARNESS ERROR:", err);
    app.exit(1);
  }
});

function pathToFileURL(p) {
  return { href: "file:///" + p.replace(/\\/g, "/") };
}
