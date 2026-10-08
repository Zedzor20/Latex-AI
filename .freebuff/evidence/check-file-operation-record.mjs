/**
 * Behavioural test of the BUILT file-operation reducer — the thing that decides
 * what a task's recorded file activity looks like.
 *
 *   node .freebuff/evidence/check-file-operation-record.mjs
 */
import { applyFileOperationEvent, MAX_PERSISTED_FILE_OPERATIONS } from "../../dist/shared/fileOperations.js";

let pass = 0;
let fail = 0;
const ck = (name, ok, detail = "") => {
  if (ok) { pass++; console.log(`PASS  ${name}`); }
  else { fail++; console.log(`FAIL  ${name}${detail ? ` — ${detail}` : ""}`); }
};

// ── 1. Repeated writes to one file aggregate into ONE entry ─────────────────
let files = [];
for (let i = 0; i < 4; i++) {
  files = applyFileOperationEvent(files, {
    phase: "start", operation: "edit", filePath: "src/app.ts",
    preview: `const a = ${i};`, at: 100 + i
  }, { messageId: "m1", chatId: "c1", taskId: "t1" });
}
files = applyFileOperationEvent(files, {
  phase: "complete", operation: "edit", filePath: "src/app.ts",
  verified: true, at: 200
}, { messageId: "m1", chatId: "c1", taskId: "t1" });

ck("four edits to one path collapse to one entry", files.length === 1, `got ${files.length}`);
ck("the entry counts four real operations", files[0]?.operations === 4, `got ${files[0]?.operations}`);
ck("the entry is committed after a verified write", files[0]?.status === "committed" && files[0]?.verified === true);
ck("the entry keeps the newest preview", files[0]?.preview === "const a = 3;");

// ── 2. The same path in a DIFFERENT message is a SEPARATE record ────────────
// Each message owns its own file activity: message 2 editing app.ts again must
// not overwrite or absorb what message 1 did to it.
const second = applyFileOperationEvent(files, {
  phase: "start", operation: "edit", filePath: "src/app.ts", at: 300
}, { messageId: "m2", chatId: "c1", taskId: "t2" });
ck("a second message gets its own record for the same path", second.length === 2, `got ${second.length}`);
ck("message 1's record is untouched", second[0]?.messageId === "m1" && second[0]?.operations === 4);
ck("message 2's record names message 2", second[1]?.messageId === "m2" && second[1]?.operations === 1);
ck("the two records have distinct stable ids", second[0]?.operationId !== second[1]?.operationId);

// A live event that arrives BEFORE its message id is known still aggregates.
let early = applyFileOperationEvent([], { phase: "start", operation: "write", filePath: "a.ts", at: 1 });
early = applyFileOperationEvent(early, { phase: "complete", operation: "write", filePath: "a.ts", at: 2 });
ck("an identity-less event still folds into one entry", early.length === 1 && early[0]?.status === "committed");

// ── 3. A running task becomes completed WITHOUT losing the record ───────────
let running = applyFileOperationEvent([], {
  phase: "start", operation: "create", filePath: "index.html", at: 1
}, { messageId: "m3" });
ck("a started operation is 'writing'", running[0]?.status === "writing");
running = applyFileOperationEvent(running, {
  phase: "complete", operation: "create", filePath: "index.html", verified: true, at: 2
}, { messageId: "m3" });
ck("it becomes 'committed' in place", running[0]?.status === "committed");
ck("the record survives the transition (still one entry)", running.length === 1);

// ── 4. A failed write is never reported as committed ────────────────────────
let failed = applyFileOperationEvent(running, {
  phase: "failed", operation: "edit", filePath: "src/x.ts", error: "ENOENT", at: 3
}, { messageId: "m3" });
ck("a failed operation is 'failed', not committed", failed.find((f) => f.filePath === "src/x.ts")?.status === "failed");

// ── 5. A stop is distinguishable from success ───────────────────────────────
let stopped = applyFileOperationEvent([], {
  phase: "failed", operation: "edit", filePath: "src/y.ts", error: "Stopped by the user.", at: 4
}, { messageId: "m3" });
ck("a user stop is recorded as 'stopped'", stopped[0]?.status === "stopped", `got ${stopped[0]?.status}`);

// ── 6. Persisted history is allowed to be longer than the live panel ────────
let many = [];
for (let i = 0; i < 30; i++) {
  many = applyFileOperationEvent(many, {
    phase: "complete", operation: "edit", filePath: `src/f${i}.ts`, verified: true, at: i
  }, { messageId: "m4" }, MAX_PERSISTED_FILE_OPERATIONS);
}
ck("a 30-file task keeps all 30 in its record", many.length === 30, `got ${many.length}`);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);
