/**
 * Evidence script: assert the BUILT main-process output contains each of the
 * fixes for this task. Run after `npm run build`.
 *
 *   node .freebuff/evidence/check-built-fixes.mjs
 */
import fs from "node:fs";

const read = (p) => fs.readFileSync(p, "utf8");
const agent = read("dist/main/agent.js");
const term = read("dist/main/interactiveTerminal.js");
const fileOps = read("dist/shared/fileOperations.js");

let pass = 0;
let fail = 0;
const ck = (name, ok, detail = "") => {
  if (ok) { pass++; console.log(`PASS  ${name}`); }
  else { fail++; console.log(`FAIL  ${name}${detail ? ` — ${detail}` : ""}`); }
};

// ── File activity persistence ────────────────────────────────────────────────
ck("agent persists the file record on the message", /fileOperations:\s*this\._fileOperationsForMessage/.test(agent));
ck("agent folds events through the shared reducer", /applyFileOperationEvent\(/.test(agent));
ck("agent stamps chat/task/message identity", /chatId:\s*this\.currentConvId/.test(agent) && /messageId:\s*this\.currentMessageId/.test(agent));
const resets = (agent.match(/_fileOperationsForMessage = \[\]/g) || []).length;
ck("agent resets the record for each new turn (>=3 sites)", resets >= 3, `found ${resets}`);
ck("persisted record has a larger bound than the live panel", /MAX_PERSISTED_FILE_OPERATIONS/.test(fileOps));
ck("reducer gives every entry a stable id", /fileOperationId/.test(fileOps));

// ── Terminal / PowerShell ────────────────────────────────────────────────────
// Compiled output has no comments, so assert the GUARD itself: a live session
// for this id is returned (and merely resized) instead of being respawned.
ck(
  "createSession returns an already-running session for the same id",
  /existing\.status === "running" && existing\.ptyProcess/.test(term)
    && /return existing;/.test(term)
);
ck("PTY output is coalesced (one forward per window)", /OUTPUT_FLUSH_MS/.test(term) && /scheduleFlush/.test(term));
ck("scrollback byte total is tracked for cheap trimming", /outputLengths/.test(term));
ck("destroySession flushes before dropping the buffer", /flushOutput\(terminalId\)/.test(term));

// ── The old broken shapes must be gone ───────────────────────────────────────
ck("no per-chunk quadratic buffer concat", !/const newBuffer = buffer \+ data/.test(term));
ck("no unconditional same-id session kill on create", !/Destroy existing session with same ID/.test(term));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);
