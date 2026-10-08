/**
 * STATIC integrity check for the two changes in this round:
 *
 *   1. "Agent changed X file" / MODIFIED / Review / +13 -1 is PERSISTED onto the
 *      assistant message instead of living in renderer state.
 *   2. Ollama models refresh automatically from ONE main-process loop.
 *
 * This is a source-shape check, NOT a behavioural test. It proves the wiring is
 * present and that the dangerous shapes are absent; it does not prove the app
 * renders correctly. Report it as such.
 *
 * Run: node .freebuff/evidence/check-persistence-and-ollama.mjs
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (p) => readFileSync(join(root, p), "utf8");

let passed = 0;
const failures = [];
function check(name, condition, detail = "") {
  if (condition) { passed++; return; }
  failures.push(`${name}${detail ? ` — ${detail}` : ""}`);
}

// ── 1. The Change Review record ─────────────────────────────────────────
const agent = read("src/main/agent.ts");
const fileOps = read("src/shared/fileOperations.ts");
const chatView = read("src/renderer/src/components/ChatView.tsx");
const app = read("src/renderer/src/App.tsx");
const diffViewer = read("src/renderer/src/components/DiffViewer.tsx");
const types = read("src/shared/types.ts");

check("fileOperations exposes compactReviewChanges", /export function compactReviewChanges/.test(fileOps));
check("persisted review is bounded", /MAX_PERSISTED_REVIEW_CHANGES/.test(fileOps));
check("compaction never blanks the diff that Review renders",
  !/diff:\s*""/.test(fileOps.split("export function compactReviewChanges")[1]?.split("}\n")[0] ?? ""));
check("compaction drops the unbounded buffers",
  /previousContent: ""/.test(fileOps) && /nextContent: ""/.test(fileOps));
check("PendingChange still carries the final diff", /diff: string;/.test(types));
check("PendingChange has a stable id (never an index)", /^  id: string;/m.test(types));

check("agent owns a per-turn review record", /_reviewChangesForMessage: PendingChange\[\] = \[\]/.test(agent));
check("the turn's review array is reset at the top of the turn, not per model attempt",
  /const pendingChanges: PendingChange\[\] = \[\];\n    this\._reviewChangesForMessage = pendingChanges;/.test(agent));
check("collectChange folds into the persisted array", /this\._reviewChangesForMessage = pendingChanges;/.test(agent));
check("the review is written onto the assistant message",
  /reviewChanges: compactReviewChanges\(this\._reviewChangesForMessage\)/.test(agent));
check("compactReviewChanges is imported by the agent",
  /import \{[^}]*compactReviewChanges[^}]*\} from "\.\.\/shared\/fileOperations\.js"/.test(agent));
check("review resets on the chat path too", (agent.match(/_reviewChangesForMessage = \[\];/g) ?? []).length >= 2);

check("ChatView rebuilds the card from the message", /message\.meta\?\.reviewChanges/.test(chatView));
check("ChatView has one shared card component", /function ChangeReviewCard\(/.test(chatView));
check("ChatView renders per-message persisted cards", /<MessageChangeReview/.test(chatView));
check("a finished turn cannot render the review twice",
  /lastRegularHasReview/.test(chatView) && /!lastRegularHasReview/.test(chatView));
check("ChatView can open a message's own review", /onOpenPersistedReview/.test(chatView));

check("App keeps a restored review set", /reviewChanges/.test(app) && /setReviewChanges/.test(app));
check("App hands the record over to the message on done",
  /persistedReview = lastDone\?\.meta\?\.reviewChanges/.test(app) && /setPendingChanges\(\[\]\)/.test(app));
check("App sends the restored set to the viewer",
  /changes=\{reviewChanges \?\? pendingChanges\}/.test(app));

check("DiffViewer has a readOnly mode", /readOnly\?: boolean/.test(diffViewer));
check("a restored review offers no Accept/Reject/Undo",
  /!readOnly && pending\.length > 0/.test(diffViewer) && /!readOnly && \(isPending/.test(diffViewer));

// ── 2. One Ollama monitor ───────────────────────────────────────────────
const monitor = read("src/main/ollamaMonitor.ts");
const main = read("src/main/main.ts");
const preload = read("src/preload/preload.cts");
const rendererFiles = [
  "src/renderer/src/App.tsx",
  "src/renderer/src/components/ChatView.tsx",
  "src/renderer/src/components/Composer.tsx",
  "src/renderer/src/components/SettingsScreen.tsx"
].map(read).join("\n");

check("the monitor is a single module", /export const ollamaMonitor = new OllamaMonitor\(\)/.test(monitor));
check("the monitor runs on ONE interval",
  (monitor.match(/setInterval\(/g) ?? []).length === 1);
check("the interval is ~5s", /OLLAMA_MONITOR_INTERVAL_MS = 5_000/.test(monitor));
check("monitor start is idempotent", /if \(this\.timer\) return;/.test(monitor));
check("an in-flight guard skips overlapping cycles", /if \(this\.inFlight\) return;/.test(monitor));
check("the monitor compares catalogs before publishing",
  /if \(!statusChanged && !modelsChanged\) return;/.test(monitor));
check("the monitor can be stopped", /stop\(\): void/.test(monitor) && /clearInterval/.test(monitor));
check("the monitor reuses the existing discovery",
  /from "\.\/ollamaService\.js"/.test(monitor) && /fetchOllamaModels/.test(monitor));
check("no model names are hardcoded in the monitor", !/qwen|llama|gemma|llava/i.test(monitor));

check("main starts the monitor", /ollamaMonitor\.start\(\)/.test(main));
check("main stops the monitor on quit", /ollamaMonitor\.stop\(\)/.test(main));
check("main no longer owns a 15s Ollama interval", !/setInterval\(\(\) => void pollOllamaStatus/.test(main));
check("the dead 15s poll function is gone", !/async function pollOllamaStatus/.test(main));
check("main subscribes to the monitor exactly once",
  (main.match(/ollamaMonitor\.onUpdate\(/g) ?? []).length === 1);
check("a catalog change has its own channel", /"ollama:catalogChanged"/.test(main));
check("a manual refresh shares the monitor's guard", /ipcMain\.handle\("ollama:refresh"[\s\S]{0,120}ollamaMonitor\.pollNow\(\)/.test(main));

check("preload exposes onCatalogChanged", /onCatalogChanged:/.test(preload) && /"ollama:catalogChanged"/.test(preload));
check("the renderer subscribes without its own timer", /onCatalogChanged\?\.\(/.test(app));
check("NO component polls Ollama on an interval",
  !/setInterval\([\s\S]{0,200}ollama/i.test(rendererFiles));

// ── Report ──────────────────────────────────────────────────────────────
console.log(`\ncheck-persistence-and-ollama: ${passed} passed, ${failures.length} failed`);
for (const failure of failures) console.log(`  FAIL  ${failure}`);
console.log("\nNOTE: source-shape assertions only. Behavioural verification (create a file,\nswitch chats, restart, start Ollama late) still has to be run against the app.\n");
process.exit(failures.length === 0 ? 0 : 1);
