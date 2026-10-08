/**
 * Which spawn options give an Electron (GUI) main process a REAL, VISIBLE
 * Windows CMD window?
 *
 * Runs in Electron because that is what matters: a console parent would just
 * hand its own console window to the child. Each variant opens a CMD that keeps
 * itself alive with a unique marker in the window title, then PowerShell lists
 * the cmd.exe processes that actually own a visible window.
 */
const { app } = require("electron");
const { spawn, execFileSync } = require("node:child_process");

function visibleCmdWindows() {
  const script = [
    "Get-Process cmd -ErrorAction SilentlyContinue",
    "| Where-Object { $_.MainWindowHandle -ne 0 }",
    "| Select-Object Id, MainWindowHandle, MainWindowTitle",
    "| ConvertTo-Json -Compress"
  ].join(" ");
  try {
    const out = execFileSync("powershell", ["-NoProfile", "-Command", script], { encoding: "utf8" }).trim();
    if (!out) return [];
    const parsed = JSON.parse(out);
    return Array.isArray(parsed) ? parsed : [parsed];
  } catch {
    return [];
  }
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const variants = [
  { name: "A detached:false stdio:ignore", opts: { windowsHide: false, detached: false, stdio: "ignore" } },
  { name: "B detached:true  stdio:ignore", opts: { windowsHide: false, detached: true, stdio: "ignore" } },
  { name: "C detached:true  piped", opts: { windowsHide: false, detached: true, stdio: ["ignore", "pipe", "pipe"] } },
  { name: "D start + cmd /k", opts: null }
];

app.whenReady().then(async () => {
  const before = visibleCmdWindows();
  console.log(`baseline visible cmd windows: ${JSON.stringify(before)}`);

  const children = [];
  for (const [index, variant] of variants.entries()) {
    const marker = `LATEXCMD${String.fromCharCode(65 + index)}`;
    const command = `title ${marker} & timeout /t 30 > nul`;
    let child;
    if (variant.opts) {
      child = spawn("cmd.exe", ["/d", "/k", command], { ...variant.opts });
    } else {
      child = spawn("cmd.exe", ["/d", "/c", "start", "\"\"", "cmd.exe", "/d", "/k", command], { windowsHide: false, detached: true, stdio: "ignore" });
    }
    children.push(child);
    console.log(`${variant.name} → pid ${child.pid ?? "(none)"}`);
  }

  await wait(4000);
  const after = visibleCmdWindows();
  console.log(`\nvisible cmd windows after spawn: ${JSON.stringify(after, null, 2)}`);
  for (const variant of variants) {
    const token = `LATEXCMD${String.fromCharCode(65 + variants.indexOf(variant))}`;
    const match = after.find((entry) => String(entry.MainWindowTitle ?? "").includes(token));
    console.log(`  ${match ? "VISIBLE" : "no window"}  ${variant.name}`);
  }

  // Clean up only what this probe opened.
  for (const entry of after) {
    if (/LATEXCMD/.test(String(entry.MainWindowTitle ?? ""))) {
      try { execFileSync("taskkill", ["/PID", String(entry.Id), "/T", "/F"], { stdio: "ignore" }); } catch { /* ignore */ }
    }
  }
  for (const child of children) {
    try { child.kill(); } catch { /* ignore */ }
  }
  app.quit();
});
